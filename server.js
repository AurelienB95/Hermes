import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';

const indexPath = path.join(__dirname, 'index.html');
const srcDir = path.join(__dirname, 'src');

app.use('/src', (req, res, next) => {
  if (!req.path.endsWith('.js')) {
    return res.status(404).end();
  }
  const resolved = path.resolve(srcDir, `.${req.path}`);
  if (!resolved.startsWith(`${srcDir}${path.sep}`)) {
    return res.status(403).end();
  }
  res.type('application/javascript; charset=utf-8');
  return res.sendFile(resolved, (err) => {
    if (err) next();
  });
});

app.get(['/', '/index.html'], (_req, res) => {
  res.sendFile(indexPath);
});

app.use((_req, res) => {
  res.sendFile(indexPath);
});

app.listen(PORT, HOST, () => {
  console.log(`Hermès server running at http://${HOST}:${PORT}`);
});
