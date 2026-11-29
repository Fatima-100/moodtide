// A46: the API documentation. openapi.yaml (in the server folder) is shown at /docs.
// Keep it up to date: test/openapi.test.js fails when a route exists that the file does not describe.
import { readFileSync } from 'node:fs';
import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';

const text = readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8');
export const openapi = YAML.parse(text);

export const docsRouter = Router();
docsRouter.get('/openapi.yaml', (_req, res) => res.type('text/yaml; charset=utf-8').send(text));
docsRouter.use('/', swaggerUi.serve, swaggerUi.setup(openapi, {
  customSiteTitle: 'MoodTide API',
  swaggerOptions: { docExpansion: 'list', defaultModelsExpandDepth: -1 },
}));
