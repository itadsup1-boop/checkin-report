const path = require('path');
const fs = require('fs');

// Root của dự án (thư mục chứa file này)
const PROJECT_ROOT = path.resolve(__dirname);

// Đọc .env thủ công để PM2 luôn nhận đúng giá trị mới nhất
function loadEnv() {
  const envPath = path.join(PROJECT_ROOT, '.env');
  if (!fs.existsSync(envPath)) return {};
  const env = {};
  fs.readFileSync(envPath, 'utf8')
    .split('\n')
    .forEach(line => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      const idx = trimmed.indexOf('=');
      if (idx === -1) return;
      const key = trimmed.slice(0, idx).trim();
      const val = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
      env[key] = val;
    });
  return env;
}

const envVars = loadEnv();

// Prefer a named tunnel so configured hostnames (for example
// manager.adsup.vn) are routed to the local services. Fall back to a
// quick tunnel only when this machine has no Cloudflare config.
const cloudflaredConfig = process.env.CLOUDFLARED_CONFIG
  || path.join(process.env.USERPROFILE || process.env.HOME || '', '.cloudflared', 'config.yml');
let namedTunnelId = '';
if (fs.existsSync(cloudflaredConfig)) {
  const configText = fs.readFileSync(cloudflaredConfig, 'utf8');
  namedTunnelId = (configText.match(/^\s*tunnel:\s*([^\s#]+)\s*$/m) || [])[1] || '';
}
const cloudflaredArgs = namedTunnelId
  ? `tunnel --protocol http2 --config "${cloudflaredConfig}" run ${namedTunnelId}`
  : 'tunnel --protocol http2 --url http://localhost:3001';

module.exports = {
  apps: [
    {
      name: 'kpi-api',
      script: 'apps/api/index.js',
      cwd: PROJECT_ROOT,
      env: {
        ...envVars,
        NODE_OPTIONS: '--dns-result-order=ipv4first --no-network-family-autoselection',
      },
      watch: false,
      autorestart: true,
      max_restarts: 10,
      restart_delay: 3000,
    },
    {
      name: 'timekeep-bot',
      script: 'apps/bot/timekeep_bot.js',
      cwd: PROJECT_ROOT,
      env: {
        ...envVars,
        NODE_OPTIONS: '--dns-result-order=ipv4first --no-network-family-autoselection',
      },
      watch: false,
      autorestart: true,
      max_restarts: 10,
      restart_delay: 3000,
    },
    {
      name: 'cloudflare-tunnel',
      script: 'cloudflared.exe',
      args: cloudflaredArgs,
      cwd: PROJECT_ROOT,
      watch: false,
      autorestart: true,
      max_restarts: 10,
      restart_delay: 5000,
      out_file: 'cloudflare.log',
      error_file: 'cf_err.log'
    }
  ],
};
