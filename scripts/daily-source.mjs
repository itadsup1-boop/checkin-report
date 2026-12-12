import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const remote = 'https://github.com/itadsup1-boop/checkin-report.git';
const branch = 'refs/heads/kpi-sync';
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
function git(args, input) {
    return execFileSync('git', args, {
        cwd, env, input, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
        stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true
    }).trimEnd();
}

function isSource(path) {
    if (/^(\.gitignore|\.dockerignore|package(-lock)?\.json|ecosystem\.config\.cjs|docker-compose\.yml|docker-start\.sh|start\.bat|khoi_dong_he_thong_kpi\.(sh|ps1)|docker\/Dockerfile\.(api|bot))$/.test(path)) return true;
    if (!/^(apps|domains|packages|scripts|docs|db)\//.test(path)) return false;
    if (/(^|\/)(uploads|backups|logs|node_modules|dist|tmp|secrets|credentials|src_backup[^/]*)\/|\.env\b|(^|\/)(dump|backup)[^/]*\.sql$/i.test(path)) return false;
    if (/^apps\/(bot|web-admin)\/public\/(apple-touch-icon\.png|icon-(192|512)\.png|logo-adsup\.jpg|manifest\.webmanifest)$/.test(path)) return true;
    if (/^apps\/web-admin\/(package(-lock)?\.json|src\/assets\/hero\.png|\.gitignore)$/.test(path)) return true;
    return /\.(js|jsx|mjs|cjs|ts|tsx|css|html|md|sql|ps1|bat|vbs|sh|svg|LICENSE)$/.test(path);
}

function snapshot() {
    if (git(['branch', '--show-current']) !== 'tree1') throw Error('Expected source branch tree1');
    if (git(['ls-files', '-u'])) throw Error('Unresolved merge');
    if (git(['remote', 'get-url', '--push', 'origin']) !== remote) throw Error('Unexpected origin');
    const files = git(['ls-files', '-co', '--exclude-standard', '-z']).split('\0').filter(isSource);
    const deleted = new Set(git(['ls-files', '-d', '-z']).split('\0'));
    const selected = files.filter(path => !deleted.has(path));
    for (const path of ['apps/bot/timekeep_bot.js', 'apps/api/index.js', 'apps/web-admin/src/app/App.jsx', 'package.json']) {
        if (!selected.includes(path)) throw Error('Missing ' + path);
    }
    // Build an independent tree so the user's staging area and working branch stay intact.
    env.GIT_INDEX_FILE = join(temp, 'index');
    git(['read-tree', '--empty']);
    git(['-c', 'core.safecrlf=false', '--literal-pathspecs', 'add', '-f', '--pathspec-from-file=-', '--pathspec-file-nul'], selected.join('\0') + '\0');
    const tree = git(['write-tree']);
    const tokens = [
        '[0-9]{8,12}:[A-Za-z0-9_-]{32,}', 'AIza[A-Za-z0-9_-]{34,}',
        'sk-[a-zA-Z0-9_-]{30,}', 'gh[pousr]_[A-Za-z0-9]{25,}', 'github_pat_[A-Za-z0-9_]{30,}',
        '-----BEGIN ([A-Z]+ )?PRIVATE KEY-----',
        'postgres(ql)?://[a-zA-Z0-9_-]+:[a-zA-Z0-9_./+=-]+@', 'eyJ[a-zA-Z0-9_=.-]{80,}',
        '(password|api_key|secret|token)[[:space:]]*[:=][[:space:]]*["\x27][a-zA-Z0-9_./+=-]{16,}["\x27]'
    ];
    try {
        const matches = git(['grep', '-IilE', '-e', tokens.join('|'), '--and', '--not',
            '-e', '^[[:space:]]*:: Parse URL: postgresql://user[:]pass@', tree, '--']);
        throw Error('Check possible secrets: ' + matches);
    } catch (error) {
        if (error.status !== 1) throw error;
    }
    console.log(selected.length, 'source files, tree', tree);
    if (process.argv[2] === '--check') return;
    if (process.argv[2] !== '--publish') throw Error('Use --check or --publish');
    const now = new Date(Date.now() + 7 * 3600000).toISOString();
    const date = now.slice(0, 10);
    const stamp = date + '-' + now.slice(11, 19).replaceAll(':', '');
    const tag = 'refs/tags/kpi/' + stamp;
    const upstream = git(['ls-remote', 'origin', branch, 'refs/tags/kpi/' + date + '-*']);
    const parent = upstream.split('\n').find(line => line.endsWith('\t' + branch))?.split('\t')[0];
    if (parent) {
        git(['fetch', '--no-tags', 'origin', branch]);
        if (git(['rev-parse', parent + '^{tree}']) === tree && upstream.includes(parent + '\trefs/tags/kpi/')) {
            console.log('Already backed up today', parent);
            return;
        }
    }
    const commit = git(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', 'KPI source ' + stamp + ' UTC+7']);
    git(['update-ref', tag, commit, '']);
    git(['push', '--atomic', 'origin', commit + ':' + branch, tag + ':' + tag]);
    const result = git(['ls-remote', 'origin', branch, tag]);
    for (const ref of [branch, tag]) {
        if (!result.split('\n').includes(commit + '\t' + ref)) throw Error('Verify ' + ref);
    }
    console.log('Verified', tag, commit);
}

const temp = mkdtempSync(join(tmpdir(), 'kpi-source-'));
try {
    snapshot();
} finally {
    rmSync(temp, { recursive: true, force: true });
}
