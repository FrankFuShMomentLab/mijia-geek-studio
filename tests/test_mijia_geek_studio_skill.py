"""
Deep Red-Green TDD evaluation suite for `mijia-geek-studio` (Skill + coupled Scripts + Core/MCP contracts).

Strict rules:
1. Baseline tests (`TestMijiaGeekStudioBaseline`) verify existing strengths that must NOT regress.
2. Deep optimization tests (`TestMijiaGeekStudioDeepOptimizations`) execute real Node/TypeScript
   modules (`createGraph`, `setup.mjs`, `audit-ledger.mjs`, `audit-skills.mjs`) and verify
   Skill-to-Code contracts. Every single optimization test MUST fail (RED) on the unmodified
   codebase and turn GREEN only after genuine fixes are applied — without weakening assertions
   or touching live private files under `data/` or `backups/`.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
SKILL_ROOT = REPO_ROOT / ".agents" / "skills" / "mijia-geek-studio"
SKILL_MD = SKILL_ROOT / "SKILL.md"
REFS_DIR = SKILL_ROOT / "references"
REFS_INDEX = REFS_DIR / "index.md"
ROOM_TEMPLATE_MD = REFS_DIR / "room-batch-lighting-template.md"
MCP_TOOLS_DIR = REPO_ROOT / "src" / "mcp" / "tools"
SETUP_JS = REPO_ROOT / "scripts" / "setup.mjs"
AUDIT_LEDGER_JS = REPO_ROOT / "scripts" / "audit-ledger.mjs"
AUDIT_SKILLS_JS = REPO_ROOT / "scripts" / "audit-skills.mjs"
EXAMPLE_LEDGER_MD = REPO_ROOT / "examples" / "automation-ledger.example.md"
EXAMPLE_PROFILE_YAML = REPO_ROOT / "examples" / "home-profile.example.yaml"
NPX_CMD = "npx.cmd" if os.name == "nt" else "npx"


def all_skill_markdown_files() -> list[Path]:
    return sorted(SKILL_ROOT.rglob("*.md"))


def registered_mcp_tools() -> set[str]:
    tools: set[str] = set()
    pattern = re.compile(r'server\.registerTool\(\s*["\'](mijia_[a-zA-Z0-9_]+)["\']')
    for ts_file in MCP_TOOLS_DIR.glob("*.ts"):
        content = ts_file.read_text(encoding="utf-8")
        tools.update(pattern.findall(content))
    return tools


class TestMijiaGeekStudioBaseline:
    """Existing strengths that must remain GREEN before and after optimization."""

    def test_frontmatter_valid(self) -> None:
        text = SKILL_MD.read_text(encoding="utf-8")
        m = re.match(r"^---\r?\n([\s\S]*?)\r?\n---", text)
        assert m is not None, "SKILL.md must start with YAML frontmatter"
        fm = m.group(1)
        assert re.search(r"^name:\s*mijia-geek-studio\s*$", fm, re.M)
        assert re.search(r"^description:\s*.{20,}$", fm, re.M)

    def test_all_mentioned_mcp_tools_are_registered(self) -> None:
        reg = registered_mcp_tools()
        assert len(reg) >= 35, f"Expected >=35 registered MCP tools, found {len(reg)}"
        unknown: list[str] = []
        tool_re = re.compile(r"\bmijia_[a-zA-Z0-9_]+\b")
        for md in all_skill_markdown_files():
            for lineno, line in enumerate(md.read_text(encoding="utf-8").splitlines(), 1):
                for tool in tool_re.findall(line):
                    if tool not in reg:
                        unknown.append(f"{md.relative_to(REPO_ROOT)}:{lineno} -> {tool}")
        assert unknown == [], f"Unknown MCP tools referenced in skill: {unknown}"

    def test_audit_ledger_cli_flags_exist(self) -> None:
        ledger_src = AUDIT_LEDGER_JS.read_text(encoding="utf-8")
        skill_text = SKILL_MD.read_text(encoding="utf-8")
        referenced_flags: set[str] = set()
        for cmd in re.findall(r"node scripts/audit-ledger\.mjs[^`\n）)]+", skill_text):
            referenced_flags.update(re.findall(r"--[a-z][a-z0-9-]+", cmd))
        assert referenced_flags, "Expected SKILL.md to reference audit-ledger.mjs flags"
        missing = [f for f in sorted(referenced_flags) if f'"{f}"' not in ledger_src]
        assert missing == [], f"Flags mentioned in SKILL.md missing in audit-ledger.mjs: {missing}"

    def test_all_relative_markdown_links_resolve(self) -> None:
        link_re = re.compile(r"\[[^\]]+\]\(([^)#:\s]+)(?:#[^)]+)?\)")
        broken: list[str] = []
        for md in all_skill_markdown_files():
            for lineno, line in enumerate(md.read_text(encoding="utf-8").splitlines(), 1):
                for target in link_re.findall(line):
                    if re.match(r"^(https?:|mailto:|file:|customization:)", target, re.I):
                        continue
                    resolved = (md.parent / target).resolve()
                    if not resolved.exists():
                        broken.append(f"{md.relative_to(REPO_ROOT)}:{lineno} -> {target}")
        assert broken == [], f"Broken relative Markdown links: {broken}"


class TestMijiaGeekStudioDeepOptimizations:
    """
    11 deep behavioral & contract tests across Core/MCP, Scripts, Examples, and Skill docs.
    Every test here MUST FAIL (RED) on the current unmodified codebase.
    """

    def test_p0_1_create_graph_atomically_disables_via_change_graph_config_and_returns_layout(self) -> None:
        """
        P0-1: Xiaomi's gateway `setGraph` ignores `cfg.enable=false` on new rules and enables
        them immediately (documented in docs/lessons-and-fixes.md #7). Relying on SKILL.md
        prompt instructions to call `mijia_get_graphs` + `mijia_toggle_graph` leaves a live
        physical mis-trigger race window, creates duplicate v1/v2 snapshots, and wastes 2+ calls.
        `createGraph(enable=false)` must atomically enforce `changeGraphConfig(enable: false)`
        and return `layout` directly so post-create `mijia_check_layout` is also unnecessary.
        """
        ts_code = """
import { createGraph } from './src/core/tools/graph.ts';

let liveEnabledOnGateway = false;
const calls: string[] = [];

const fakeXiaomiGateway = {
  async callApi(method: string, params: Record<string, any>) {
    calls.push(method);
    if (method === 'getGraphList') return [];
    if (method === 'getVarScopeList') return { scopes: [] };
    if (method === 'getVarList') return {};
    if (method === 'setGraph') {
      // Real Xiaomi gateway quirk: setGraph on a new rule forces enable=true regardless of cfg.enable!
      liveEnabledOnGateway = true;
      return undefined;
    }
    if (method === 'changeGraphConfig') {
      liveEnabledOnGateway = Boolean(params.enable);
      return undefined;
    }
    throw new Error('Unexpected method: ' + method);
  }
};

const res = await createGraph(fakeXiaomiGateway as any, {
  name: 'Draft Safety Test',
  enable: false,
  nodes: [
    { id: 'w1', type: 'delay', cfg: { name: 'delay', version: 1 }, props: { timeout: 1000 }, inputs: { input: null }, outputs: { output: [] } }
  ],
});

// Idempotent retry case: existing graph matches nodes, gateway still enabled until changeGraphConfig(false)
let retryLiveEnabled = true;
const retryCalls: string[] = [];
const retryGateway = {
  async callApi(method: string, params: Record<string, any>) {
    retryCalls.push(method);
    if (method === 'getGraphList') return [{ id: '9000000000001' }];
    if (method === 'getVarScopeList') return { scopes: [] };
    if (method === 'getGraph') {
      return {
        id: '9000000000001',
        nodes: [
          { id: 'w1', type: 'delay', cfg: { name: 'delay', version: 1 }, props: { timeout: 1000 }, inputs: { input: null }, outputs: { output: [] } }
        ],
      };
    }
    if (method === 'setGraph') { retryLiveEnabled = true; return undefined; }
    if (method === 'changeGraphConfig') { retryLiveEnabled = Boolean(params.enable); return undefined; }
    throw new Error('Unexpected method: ' + method);
  }
};
const retryRes = await createGraph(retryGateway as any, {
  graphId: '9000000000001',
  name: 'Draft Retry Test',
  enable: false,
  nodes: [
    { id: 'w1', type: 'delay', cfg: { name: 'delay', version: 1 }, props: { timeout: 1000 }, inputs: { input: null }, outputs: { output: [] } }
  ],
});

console.log(JSON.stringify({
  success: res.success,
  liveEnabledOnGateway,
  calls,
  hasLayout: Boolean((res.data as any)?.layout),
  retrySuccess: retryRes.success,
  retryLiveEnabled,
  retryCalls,
}));
"""
        with tempfile.TemporaryDirectory(prefix="pytest-p0-1-") as tmp:
            tsx_cli = REPO_ROOT / "node_modules" / "tsx" / "dist" / "cli.mjs"
            env = {**os.environ, "MIJIA_BACKUP_DIR": tmp}
            proc = subprocess.run(
                ["node", str(tsx_cli), "-"],
                input=ts_code,
                cwd=str(REPO_ROOT),
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                check=True,
            )
            out = json.loads(proc.stdout.strip().splitlines()[-1])
            assert out["success"] is True
            assert out["liveEnabledOnGateway"] is False, (
                f"New draft rule remained LIVE (enable=true) on Xiaomi gateway! API calls={out['calls']}"
            )
            assert "changeGraphConfig" in out["calls"], (
                "createGraph(enable=false) must call changeGraphConfig to guarantee draft state."
            )
            assert out["hasLayout"] is True, (
                "createGraph should return layout report directly to avoid extra mijia_check_layout call."
            )
            assert out["retrySuccess"] is True and out["retryLiveEnabled"] is False, (
                f"Resumed draft retry skipped changeGraphConfig(enable=false)! calls={out['retryCalls']}"
            )

        mcp_graph_src = (MCP_TOOLS_DIR / "graph.ts").read_text(encoding="utf-8")
        assert "创建或更新设备节点前必须先通过本校验和 mijia_validate_graph" not in mcp_graph_src, (
            "mijia_validate_graph_capabilities tool description contradicts SKILL.md by mandating redundant pre-checks."
        )
        create_desc_m = re.search(r'"mijia_create_graph"[\s\S]*?返回：([\s\S]*?)错误处理：', mcp_graph_src)
        assert create_desc_m is not None and "layout" in create_desc_m.group(1) and "enable" in create_desc_m.group(1), (
            "mijia_create_graph MCP tool description must document returned `enable` and `layout` fields."
        )

    def test_p0_2_setup_export_ledger_parses_real_mcp_devices_and_matches_skill_schema(self) -> None:
        """
        P0-2: `scripts/setup.mjs --export-ledger` currently calls `mijia_get_devices` with `{}`
        (which defaults to Markdown text, not JSON) and either exports 0 devices or crashes on `{`
        in device names; plus its YAML schema (`kind`, no `light_groups`, no `cloud_bridge_speakers`,
        no `online`) contradicts `SKILL.md:27`, `room-batch-lighting-template.md:26-27`, and
        `examples/home-profile.example.yaml`.
        """
        real_devices = [
            {
                "did": "group.2000000000001",
                "name": "客厅主灯组",
                "modelName": "米家灯组",
                "online": True,
                "roomName": "客厅",
            },
            {
                "did": "1000000101",
                "name": "客厅{氛围}灯带",
                "modelName": "米家追光氛围灯带",
                "online": True,
                "roomName": "客厅",
            },
            {
                "did": "1000000102",
                "name": "客厅中控屏",
                "modelName": "小米智能中控屏",
                "online": True,
                "roomName": "客厅",
            },
        ]

        class RealContractMcpHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:
                return

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                if body.get("method") == "initialize":
                    resp = {"jsonrpc": "2.0", "id": body["id"], "result": {"protocolVersion": "2024-11-05"}}
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("mcp-session-id", "test-session")
                    self.end_headers()
                    self.wfile.write(json.dumps(resp).encode("utf-8"))
                    return

                params = body.get("params") or {}
                args = params.get("arguments") or {}
                fmt = args.get("response_format", "markdown")
                structured = {"count": len(real_devices), "devices": real_devices}
                if fmt == "json":
                    text_out = json.dumps(structured, ensure_ascii=False)
                else:
                    # Exact markdown behavior of src/mcp/tools/device.ts when response_format is omitted
                    lines = [f"# 设备列表 ({len(real_devices)})"]
                    for d in real_devices:
                        lines.append(
                            f"- {d['name']} ({d['did']}) | {d['roomName']} | {d['modelName']} | [在线]"
                        )
                    text_out = "\n".join(lines)

                resp = {
                    "jsonrpc": "2.0",
                    "id": body["id"],
                    "result": {
                        "content": [{"type": "text", "text": text_out}],
                        "structuredContent": structured,
                    },
                }
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps(resp, ensure_ascii=False).encode("utf-8"))

        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]

        server = HTTPServer(("127.0.0.1", port), RealContractMcpHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with tempfile.TemporaryDirectory(prefix="pytest-p0-2-") as tmp:
                tmp_repo = Path(tmp) / "repo"
                (tmp_repo / "scripts").mkdir(parents=True)
                # Copy unmodified setup.mjs into isolated temp repo so REPO_ROOT/data never touches real data/
                shutil.copy2(SETUP_JS, tmp_repo / "scripts" / "setup.mjs")

                proc = subprocess.run(
                    ["node", str(tmp_repo / "scripts" / "setup.mjs"), "--export-ledger", "--port", str(port)],
                    cwd=str(tmp_repo),
                    capture_output=True,
                    text=True,
                )
                assert proc.returncode == 0, f"setup.mjs --export-ledger crashed: {proc.stderr}\n{proc.stdout}"
                yaml_text = (tmp_repo / "data" / "home-profile.yaml").read_text(encoding="utf-8")

                assert "total_devices: 3" in yaml_text, f"Exported 0 or wrong device count:\n{yaml_text}"
                # Schema contract required by SKILL.md:27 & room-batch-lighting-template.md:26-27
                assert "\nlight_groups:\n" in yaml_text, "Missing top-level `light_groups:` required by Skill"
                assert "\ncloud_bridge_speakers:\n" in yaml_text, (
                    "Missing top-level `cloud_bridge_speakers:` required by Skill"
                )
                assert "category:" in yaml_text, "Room entries must use `category:` (not `kind:`) per SKILL.md:27"
                assert "online:" in yaml_text, "Room entries must include `online:` per SKILL.md:27"
                assert "model:" in yaml_text, "Room entries must include `model:` (from model/modelName) per SKILL.md:27"

                example_yaml = EXAMPLE_PROFILE_YAML.read_text(encoding="utf-8")
                assert "\nlight_groups:\n" in example_yaml and "category:" in example_yaml, (
                    "examples/home-profile.example.yaml must share the same schema as export-ledger & SKILL.md"
                )
                html_text = (tmp_repo / "data" / "devices-preview.html").read_text(encoding="utf-8")
                assert "未知型号" not in html_text and "米家灯组" in html_text, (
                    "devices-preview.html fell back to '未知型号' because renderLedgerHtml ignored `modelName`!"
                )
        finally:
            server.shutdown()
            server.server_close()

    def test_p0_3_example_automation_ledger_is_compatible_with_audit_ledger_and_empty_ledger_fails(self) -> None:
        """
        P0-3: `examples/automation-ledger.example.md` must parse cleanly in `scripts/audit-ledger.mjs`
        with non-zero rules, voice mappings, variables, and pending items; and `auditLedgerMarkdown`
        must NOT report `ok: true` when required sections are completely missing/unparseable.
        """
        node_code = f"""
import fs from "node:fs";
import {{ pathToFileURL }} from "node:url";
const mod = await import(pathToFileURL({json.dumps(str(AUDIT_LEDGER_JS))}).href);
const exampleRes = mod.auditLedgerMarkdown(fs.readFileSync({json.dumps(str(EXAMPLE_LEDGER_MD))}, "utf8"));
const brokenRes = mod.auditLedgerMarkdown("# Random Wrong File\\n\\n## 1. Nothing matching\\n");
const malformedS2Res = mod.auditLedgerMarkdown("# Broken Table\\n\\n## 二、 极客版自动化规则总账\\n\\n| bad | row |\\n| --- | --- |\\n");
console.log(JSON.stringify({{
  example: {{
    rules: exampleRes.section2RuleCount,
    mappings: exampleRes.section3MappingCount,
    nodes: exampleRes.nodes.length,
    vars: exampleRes.variables.length,
    pending: exampleRes.pending.open.length + exampleRes.pending.deferred.length,
    ok: exampleRes.ok,
  }},
  brokenOk: brokenRes.ok,
  brokenWarnings: brokenRes.formatWarnings.length,
  malformedS2Ok: malformedS2Res.ok,
  malformedS2Warnings: malformedS2Res.formatWarnings.length,
}}));
"""
        proc = subprocess.run(
            ["node", "--input-type=module", "-e", node_code],
            capture_output=True,
            text=True,
            check=True,
        )
        data = json.loads(proc.stdout.strip())
        ex = data["example"]
        assert ex["rules"] >= 3, f"Example ledger parsed 0 rules in audit-ledger.mjs: {ex}"
        assert ex["mappings"] >= 1, f"Example ledger parsed 0 voice/manual mappings in audit-ledger.mjs: {ex}"
        assert ex["nodes"] >= 1, f"Example ledger parsed 0 gateway/screen nodes in audit-ledger.mjs: {ex}"
        assert ex["vars"] >= 1, f"Example ledger parsed 0 global variables in audit-ledger.mjs: {ex}"
        assert ex["pending"] >= 1, f"Example ledger parsed 0 OPEN/DEFERRED items in audit-ledger.mjs: {ex}"
        assert ex["ok"] is True, f"Example ledger failed audit-ledger.mjs checks: {ex}"
        assert data["brokenOk"] is False and data["brokenWarnings"] > 0, (
            "auditLedgerMarkdown returned false-green ok=true on a markdown file missing all required sections!"
        )
        assert data["malformedS2Ok"] is False and data["malformedS2Warnings"] > 0, (
            "auditLedgerMarkdown returned false-green ok=true when Section 2 exists but parses 0 rules!"
        )

    def test_p0_4_setup_client_mount_does_not_violate_audit_skills_hygiene(self) -> None:
        """
        P0-4: Running `scripts/setup.mjs` in a workspace that already contains `.agents/skills/mijia-geek-studio`
        and `.agents/plugins/mijia-mcp` must NOT leak loose global skills or global MCP entries into
        `~/.gemini/config` / `~/.agents/skills` that immediately cause `scripts/audit-skills.mjs` to fail!
        """
        with tempfile.TemporaryDirectory(prefix="pytest-p0-4-") as tmp:
            tmp_path = Path(tmp)
            fake_home = tmp_path / "home"
            (fake_home / ".gemini" / "antigravity").mkdir(parents=True)
            (fake_home / ".gemini" / "config").mkdir(parents=True)

            tmp_repo = tmp_path / "repo"
            shutil.copytree(REPO_ROOT / ".agents" / "skills", tmp_repo / ".agents" / "skills")
            shutil.copytree(REPO_ROOT / "extension", tmp_repo / "extension")
            shutil.copytree(REPO_ROOT / "examples", tmp_repo / "examples")
            (tmp_repo / "docs").mkdir(parents=True)
            shutil.copy2(REPO_ROOT / "docs" / "lessons-and-fixes.md", tmp_repo / "docs" / "lessons-and-fixes.md")
            (tmp_repo / "scripts").mkdir(parents=True)
            for script_name in ("setup.mjs", "audit-ledger.mjs", "rules.mjs"):
                shutil.copy2(REPO_ROOT / "scripts" / script_name, tmp_repo / "scripts" / script_name)

            env = {
                **os.environ,
                "HOME": str(fake_home),
                "USERPROFILE": str(fake_home),
            }
            setup_proc = subprocess.run(
                [
                    "node",
                    str(tmp_repo / "scripts" / "setup.mjs"),
                    "--gateway",
                    "192.0.2.10",
                    "--skip-build",
                    "--skip-service",
                    "--clients",
                    "antigravity",
                ],
                cwd=str(tmp_repo),
                env=env,
                capture_output=True,
                text=True,
            )
            assert setup_proc.returncode == 0, f"setup.mjs failed: {setup_proc.stderr}"

            # Antigravity must receive workspace-scoped plugin under .agents/plugins/mijia-mcp/
            # and NEVER pollute global ~/.gemini/antigravity/mcp_config.json or ~/.gemini/config/mcp_config.json
            ws_plugin_mcp = tmp_repo / ".agents" / "plugins" / "mijia-mcp" / "mcp_config.json"
            ws_plugin_meta = tmp_repo / ".agents" / "plugins" / "mijia-mcp" / "plugin.json"
            assert ws_plugin_mcp.exists() and ws_plugin_meta.exists(), (
                "setup.mjs --clients antigravity failed to generate workspace plugin .agents/plugins/mijia-mcp/"
            )
            ws_mcp_cfg = json.loads(ws_plugin_mcp.read_text(encoding="utf-8"))
            assert ws_mcp_cfg.get("mcpServers", {}).get("mijia-geek-studio", {}).get("url") == "http://127.0.0.1:3790/mcp"
            assert not (fake_home / ".gemini" / "antigravity" / "mcp_config.json").exists(), (
                "setup.mjs leaked global MCP config into ~/.gemini/antigravity/mcp_config.json!"
            )
            assert not (fake_home / ".gemini" / "config" / "mcp_config.json").exists(), (
                "setup.mjs leaked global MCP config into ~/.gemini/config/mcp_config.json!"
            )

            node_code = f"""
import {{ pathToFileURL }} from "node:url";
const mod = await import(pathToFileURL({json.dumps(str(AUDIT_SKILLS_JS))}).href);
const report = await mod.auditSkills({{
  repoRoot: {json.dumps(str(tmp_repo))},
  homeDir: {json.dumps(str(fake_home))},
  geminiConfigDir: {json.dumps(str(fake_home / ".gemini" / "config"))},
  agentsGlobalDir: {json.dumps(str(fake_home / ".agents"))},
  useLiveRpc: false,
}});
console.log(JSON.stringify({{
  ok: report.ok,
  looseGlobalSkills: report.looseGlobalSkills.map((s) => s.dirName),
  globalMcpServers: report.globalMcpServers,
  workspaceIssues: report.workspaceIssues,
}}));
"""
            audit_proc = subprocess.run(
                ["node", "--input-type=module", "-e", node_code],
                capture_output=True,
                text=True,
                check=True,
            )
            report = json.loads(audit_proc.stdout.strip())
            assert report["ok"] is True, (
                f"setup.mjs polluted global skills/MCP and broke audit-skills.mjs! report={report}"
            )

    def test_p1_1_no_redundant_post_create_validation_or_manual_toggle_workaround_in_skill(self) -> None:
        """
        P1-1: Once `createGraph` enforces validation + `changeGraphConfig(enable=false)` + `layout`,
        SKILL.md must not instruct post-create `mijia_validate_graph` / `mijia_validate_graph_capabilities`
        or mandatory `mijia_get_graphs` + `mijia_toggle_graph` after every `mijia_create_graph`.
        """
        text = SKILL_MD.read_text(encoding="utf-8")
        assert not re.search(r"创建后补跑.{0,40}mijia_validate_graph", text), (
            "SKILL.md still instructs redundant post-create validation calls."
        )
        assert not re.search(r"写完必须调用\s*`?mijia_get_graphs`?.{0,50}mijia_toggle_graph", text), (
            "SKILL.md still offloads the setGraph auto-enable bug onto manual LLM polling + toggle calls."
        )

    def test_p1_2_no_unconditional_post_write_check_layout(self) -> None:
        """
        P1-2: `mijia_create_graph`, `mijia_patch_graph`, and `mijia_put_graph_text` return `layout`
        in their write response; SKILL.md and room-batch-lighting-template.md must not mandate
        an unconditional extra `mijia_check_layout` round-trip after every write.
        """
        skill_text = SKILL_MD.read_text(encoding="utf-8")
        tpl_text = ROOM_TEMPLATE_MD.read_text(encoding="utf-8")
        assert not re.search(r"写完立即调用\s*\*{0,2}`?mijia_check_layout", skill_text), (
            "SKILL.md still mandates unconditional mijia_check_layout after every write."
        )
        assert not re.search(r"^\s*3\.\s*调用\s*`?mijia_check_layout", tpl_text, re.M), (
            "room-batch-lighting-template.md Step 3 still mandates unconditional mijia_check_layout."
        )

    def test_p1_3_progressive_disclosure_budget_dedup_and_monolith_guard(self) -> None:
        """
        P1-3: `SKILL.md` must stay lean (<= 10,000 UTF-8 bytes), eliminate duplicate `--turn-chrome`
        instructions, delegate hardware-specific driver edge cases (`KEKINY` / `功率分流`) to
        `references/`, and explicitly warn against loading the 51 KB `mijia-complete-reference.md`
        in full when `rule-text-format.md` or targeted section reads suffice.
        """
        raw_bytes = SKILL_MD.read_bytes()
        text = raw_bytes.decode("utf-8")
        assert len(raw_bytes) <= 10_000, (
            f"SKILL.md is bloated ({len(raw_bytes)} bytes > 10,000 byte budget)."
        )
        assert text.count("--turn-chrome") <= 1, (
            f"SKILL.md duplicates --turn-chrome ({text.count('--turn-chrome')} occurrences)."
        )
        assert "KEKINY" not in text and "功率分流" not in text, (
            "Hardware-specific KEKINY/CW power-split detail should live in references/, not SKILL.md."
        )
        assert re.search(r"mijia-complete-reference\.md.{0,60}(按需|切勿全量|勿全量|章节|raw)", text), (
            "SKILL.md does not guard against loading the 51 KB mijia-complete-reference.md monolith in full."
        )

    def test_p1_4_decouple_hardcoded_private_7_room_floorplan_and_add_ledger_bootstrap(self) -> None:
        """
        P1-4: Skill references must not hardcode any personal floorplan or floor-prefixed screen/room
        identifiers as a fixed lookup table; and `SKILL.md` must document bootstrapping
        `data/00_自动化总账.md` from `examples/automation-ledger.example.md` when absent.
        """
        private_patterns = [
            (r"\bB\d+\s*智能屏", "floor-prefixed panel"),
            (r"\b\d+F\s*客厅中控屏", "floor-prefixed living panel"),
            (r"(?:工作室|次卧)中控屏", "private room panel"),
            (r"一楼卧室|衣帽间|地下室", "private floorplan room"),
            (r"\$(?:mbToilet|b2Outdoor)\w*", "private variable name"),
            (r"\bB\d+_[A-Za-z0-9_]+", "floor-prefixed virtual event"),
        ]
        leaks: list[str] = []
        for md in sorted(REFS_DIR.rglob("*.md")):
            content = md.read_text(encoding="utf-8")
            for pat, label in private_patterns:
                m = re.search(pat, content)
                if m:
                    leaks.append(f"{md.relative_to(REPO_ROOT)} -> {label} ({m.group(0)})")
        assert leaks == [], (
            f"Skill references still leak private home floorplan/identifiers: {leaks}"
        )

        skill_text = SKILL_MD.read_text(encoding="utf-8")
        assert "automation-ledger.example.md" in skill_text, (
            "SKILL.md does not specify bootstrapping data/00_自动化总账.md from examples/automation-ledger.example.md when missing."
        )

    def test_p2_1_mcp_tool_return_contracts_accurate_in_skill_md(self) -> None:
        """
        P2-1: `mijia_status({ verify: true })` returns `connected: false` / `responsive: false`
        (never `[AUTH_REQUIRED]`), and `mijia_get_graph` returns `hash` / `layoutHash`
        (passed as `baseHash` / `baseLayoutHash` to `mijia_patch_graph`).
        """
        text = SKILL_MD.read_text(encoding="utf-8")
        m = re.search(r"###\s*1\.[\s\S]*?(?=\n###\s*2\.)", text)
        assert m is not None, "Could not locate Step 1 in SKILL.md"
        step1 = m.group(0)
        assert not re.search(r"返回\s*`?\[AUTH_REQUIRED\]`?\s*或\s*`?responsive:\s*false`?", step1), (
            "SKILL.md Step 1 inaccurately states mijia_status(verify=true) returns [AUTH_REQUIRED]."
        )
        assert "connected: false" in step1 and "responsive: false" in step1, (
            "SKILL.md Step 1 must positively document connected: false and responsive: false."
        )
        assert not re.search(r"mijia_get_graph\([^)]*\)`?\s*取得\s*`?baseHash", text), (
            "SKILL.md inaccurately states mijia_get_graph returns `baseHash` instead of `hash`."
        )
        assert re.search(r"mijia_get_graph[\s\S]{0,60}`hash`[\s\S]{0,20}`layoutHash`[\s\S]{0,40}`baseHash`[\s\S]{0,20}`baseLayoutHash`", text), (
            "SKILL.md must positively map mijia_get_graph's hash/layoutHash -> mijia_patch_graph's baseHash/baseLayoutHash."
        )

    def test_p2_2_no_dead_repo_paths_unindexed_refs_or_stale_upstream_repo_name(self) -> None:
        """
        P2-2: Every concrete repo file path in skill docs must exist, every file under `references/`
        must be listed in `references/index.md`, and prose must not say '克隆了 oh-my-sage 仓库'.
        """
        path_re = re.compile(r"(?:docs|scripts|extension|src|examples)/[A-Za-z0-9_.\-/]+\.[A-Za-z0-9]+")
        missing_paths: list[str] = []
        stale_names: list[str] = []
        for md in all_skill_markdown_files():
            for lineno, line in enumerate(md.read_text(encoding="utf-8").splitlines(), 1):
                if re.search(r"oh-my-sage\s*仓库", line, re.I):
                    stale_names.append(f"{md.relative_to(REPO_ROOT)}:{lineno}")
                for rel_path in path_re.findall(line):
                    if "*" in rel_path or "<" in rel_path or rel_path == "extension/manifest.json":
                        continue
                    if not (REPO_ROOT / rel_path).exists():
                        missing_paths.append(f"{md.relative_to(REPO_ROOT)}:{lineno} -> {rel_path}")

        index_text = REFS_INDEX.read_text(encoding="utf-8")
        unindexed = [
            md.relative_to(REFS_DIR).as_posix()
            for md in sorted(REFS_DIR.rglob("*.md"))
            if md.name != "index.md" and md.relative_to(REFS_DIR).as_posix() not in index_text
        ]
        assert missing_paths == [], f"Dead repo paths in skill docs: {missing_paths}"
        assert unindexed == [], f"Reference files omitted from references/index.md: {unindexed}"
        assert stale_names == [], f"Stale upstream repo name in skill docs: {stale_names}"

    def test_p2_3_audit_skills_detects_ref_broken_links_orphan_refs_and_dead_repo_paths(self) -> None:
        """
        P2-3: `scripts/audit-skills.mjs` must recursively check `references/**/*.md` for broken
        relative links, detect unindexed files in `references/`, and flag dead repo path references
        (`docs/...`, `scripts/...`, `examples/...`).
        """
        with tempfile.TemporaryDirectory(prefix="pytest-p2-3-") as tmp:
            tmp_path = Path(tmp)
            repo = tmp_path / "repo"
            skill_dir = repo / ".agents" / "skills" / "demo-skill"
            refs_dir = skill_dir / "references"
            refs_dir.mkdir(parents=True)

            (skill_dir / "SKILL.md").write_text(
                "---\nname: demo-skill\ndescription: Demo skill for auditor verification.\n---\n"
                "See [index](references/index.md).\n",
                encoding="utf-8",
            )
            (refs_dir / "index.md").write_text("# Index\n- [a](a.md)\n", encoding="utf-8")
            (refs_dir / "a.md").write_text(
                "# A\nBroken link: [missing](does-not-exist.md)\n"
                "Dead repo doc: `docs/ghost-guide.md`\n",
                encoding="utf-8",
            )
            (refs_dir / "orphan.md").write_text("# Orphan\n", encoding="utf-8")

            node_code = f"""
import {{ pathToFileURL }} from "node:url";
const mod = await import(pathToFileURL({json.dumps(str(AUDIT_SKILLS_JS))}).href);
const res = await mod.auditSkills({{
  repoRoot: {json.dumps(str(repo))},
  geminiConfigDir: {json.dumps(str(tmp_path / "gemini"))},
  agentsGlobalDir: {json.dumps(str(tmp_path / "agents"))},
  useLiveRpc: false,
}});
console.log(JSON.stringify({{ ok: res.ok, workspaceIssues: res.workspaceIssues }}));
"""
            proc = subprocess.run(
                ["node", "--input-type=module", "-e", node_code],
                capture_output=True,
                text=True,
                check=True,
            )
            payload = json.loads(proc.stdout.strip())
            issues = payload["workspaceIssues"]
            assert payload["ok"] is False, f"auditSkills missed reference/path defects: {payload}"
            assert any("does-not-exist.md" in i for i in issues), f"Missed nested broken link: {issues}"
            assert any("orphan.md" in i for i in issues), f"Missed orphan reference file: {issues}"
            assert any("docs/ghost-guide.md" in i for i in issues), f"Missed dead repo path reference: {issues}"

    def test_p1_5_ponytail_no_dead_bridge_split_exporter_or_json_slice_hack(self) -> None:
        """
        P1-5 (Ponytail `delete` / `merge` / `reuse` audit):
        1. `delete`: `scripts/browser-bridge.py` is explicitly marked `[LEGACY / ARCHIVED]`, has 0 callers
           since MV3 extension migration, and misleads agents scanning `scripts/` — git history is the archive.
        2. `merge`: `AGENTS.md:19` still instructs `python scripts/export-dashboard.py` while `README.md:106`
           and `package.json` use `npm run export-ledger`, splitting onboarding across two divergent exporters.
        3. `reuse`: `scripts/setup.mjs` must read MCP `structuredContent` (same contract as `scripts/rules.mjs:62`)
           instead of the broken `contentText.indexOf("{")` substring hack.
        """
        dead_bridge = REPO_ROOT / "scripts" / "browser-bridge.py"
        assert not dead_bridge.exists(), (
            "Ponytail [delete]: scripts/browser-bridge.py is dead [LEGACY / ARCHIVED] code with 0 callers."
        )
        agents_md = (REPO_ROOT / "AGENTS.md").read_text(encoding="utf-8")
        assert "export-dashboard.py" not in agents_md and "export-ledger" in agents_md, (
            "Ponytail [merge]: AGENTS.md still instructs legacy `python scripts/export-dashboard.py` "
            "instead of the unified `npm run export-ledger`."
        )
        setup_src = SETUP_JS.read_text(encoding="utf-8")
        assert 'indexOf("{")' not in setup_src and "structuredContent" in setup_src, (
            "Ponytail [reuse]: scripts/setup.mjs still uses fragile `indexOf('{')` slicing instead of `structuredContent`."
        )

