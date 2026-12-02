// Example consumer: supply your existing Express app and per-user run lookup.
// This module neither logs in nor starts another HTTP server.
import { buildReport, prepareReport } from '../node/index.mjs';

export function registerReportRoutes(app, getFiles) {
  app.get('/reports/:runId', (req, res, next) => {
    try {
      const files = getFiles(req.params.runId, req);
      if (!files) return res.sendStatus(404);
      const { html, fatal } = buildReport({ files });
      if (fatal.length) return res.status(422).json({ fatal });
      res.set('Cache-Control', 'no-store').type('html').send(html);
    } catch (error) { next(error); }
  });
  app.get('/reports/:runId/data', (req, res, next) => {
    try {
      const files = getFiles(req.params.runId, req);
      if (!files) return res.sendStatus(404);
      const { report, fatal } = prepareReport({ files });
      if (fatal.length) return res.status(422).json({ fatal });
      res.set('Cache-Control', 'no-store').json({ report });
    } catch (error) { next(error); }
  });
}
