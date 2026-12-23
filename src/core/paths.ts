import fs from 'node:fs';
import path from 'node:path';

/**
 * Resolve the project root for mijia-geek-studio.
 * Precedence: MIJIA_STUDIO_HOME env var -> walk up from __dirname looking for package.json.
 */
export function resolveStudioRoot(): string {
    const fromEnv = process.env.MIJIA_STUDIO_HOME?.trim();
    if (fromEnv) return path.resolve(fromEnv);

    let dir = __dirname;
    for (let i = 0; i < 6; i++) {
        const pkgPath = path.join(dir, 'package.json');
        if (fs.existsSync(pkgPath)) {
            try {
                const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { name?: string };
                if (pkg.name === 'mijia-geek-studio' || pkg.name?.startsWith('oh-my-sage')) {
                    return dir;
                }
            } catch {
                // ignore malformed package.json
            }
        }
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
    }
    return path.resolve(__dirname, '../..');
}

export function resolveStudioDataDir(): string {
    return path.join(resolveStudioRoot(), 'data');
}

export function resolveStudioBackupDir(): string {
    return path.join(resolveStudioRoot(), 'backups');
}
