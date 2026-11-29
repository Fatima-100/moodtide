/* A46: openapi.yaml must describe the real API, and /docs must serve it. No test data is written.
   Location: moodtide-backend/server/test/openapi.test.js */
import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../src/app.js';
import { openapi } from '../src/docs.js';
import { closePool } from '../src/db.js';
import * as S from '../src/schemas.js';

after(closePool);

/** Every route Express knows under /api, written the way OpenAPI writes it. */
function expressRoutes() {
  const found = [];
  const prefix = (layer) => (layer.regexp.fast_slash ? ''
    : layer.regexp.source.replace('^\\/', '/').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/'));
  const walk = (stack, base) => {
    for (const layer of stack) {
      if (layer.route) {
        const path = (base + layer.route.path).replace(/:(\w+)/g, '{$1}').replace(/\/$/, '');
        if (path.startsWith('/api')) for (const method of Object.keys(layer.route.methods)) found.push(`${method} ${path}`);
      } else if (layer.handle.stack) walk(layer.handle.stack, base + prefix(layer));
    }
  };
  walk(app._router.stack, '');
  return found.sort();
}
const documented = Object.entries(openapi.paths).flatMap(([path, ops]) => Object.entries(ops).map(([method, op]) => ({ method, path, op })));

describe('openapi.yaml', () => {
  test('describes every route, and no route that does not exist', () => {
    assert.deepEqual(documented.map((d) => `${d.method} ${d.path}`).sort(), expressRoutes());
  });

  test('every operation has a summary, a unique id and a success example', () => {
    assert.equal(new Set(documented.map((d) => d.op.operationId)).size, documented.length);
    for (const { method, path, op } of documented) {
      assert.ok(op.summary, `${method} ${path}: summary`);
      const ok = op.responses['200'] ?? op.responses['201'];
      const media = ok?.content?.['application/json'];
      assert.ok(media && (media.example !== undefined || media.examples), `${method} ${path}: success example`);
    }
  });

  test('every request body has an example, and path parameters are declared', () => {
    for (const { method, path, op } of documented) {
      const media = op.requestBody?.content['application/json'];
      if (op.requestBody) assert.ok(media.example !== undefined, `${method} ${path}: request example`);
      const declared = (op.parameters ?? []).filter((p) => p.in === 'path').map((p) => p.name);
      assert.deepEqual(declared, [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]), `${method} ${path}`);
    }
  });

  test('request examples pass the server\'s own validation', () => {
    const schemas = {
      '/api/auth/register': S.registerSchema, '/api/auth/login': S.loginSchema, '/api/preferences': S.preferencesSchema,
      '/api/checkins': S.checkinSchema, '/api/mood/correct': S.moodCorrectSchema, '/api/plays': S.playSchema, '/api/ratings': S.ratingSchema,
      '/api/playlists': S.playlistCreateSchema, '/api/playlists/{id}/songs': S.playlistAddSongSchema, '/api/reports': S.reportSchema,
      '/api/feedback': S.feedbackSchema, '/api/billing/checkout': S.checkoutSchema, '/api/creator/register': S.creatorRegisterSchema,
      '/api/creator/uploads': S.uploadRequestSchema, '/api/admin/uploads/{id}': S.moderateUploadSchema,
      '/api/admin/songs/{id}/takedown': S.takedownSongSchema, '/api/admin/reports/{id}': S.moderateReportSchema,
    };
    for (const [path, schema] of Object.entries(schemas)) {
      const op = openapi.paths[path].post ?? openapi.paths[path].put;
      const r = schema.safeParse(op.requestBody.content['application/json'].example);
      assert.ok(r.success, `${path}: ${r.error?.issues[0]?.message}`);
    }
  });

  test('documents LIMIT_REACHED on every call that has a daily limit', () => {
    for (const path of ['/api/plays', '/api/suggestions/generate', '/api/playlists', '/api/playlists/journey'])
      assert.equal(openapi.paths[path].post.responses['402'].$ref, '#/components/responses/LimitReached', path);
    const examples = openapi.components.responses.LimitReached.content['application/json'].examples;
    assert.deepEqual(Object.keys(examples).sort(), ['journeys', 'playlists', 'refreshes', 'skips']);
    for (const e of Object.values(examples)) assert.equal(e.value.code, 'LIMIT_REACHED');
  });

  test('has no token or password hash in it', () => {
    assert.ok(!/eyJ[\w-]{10,}\.[\w-]{10,}\.|\$2[aby]\$\d\d\$/.test(JSON.stringify(openapi)));
  });
});

describe('/docs', () => {
  test('serves the page, its script and the YAML file without a login', async () => {
    const page = await request(app).get('/docs/');
    assert.equal(page.status, 200);
    assert.match(page.text, /<title>MoodTide API<\/title>/);
    assert.match((await request(app).get('/docs/swagger-ui-init.js')).text, /MoodTide API/);
    const yaml = await request(app).get('/docs/openapi.yaml');
    assert.equal(yaml.status, 200);
    assert.match(yaml.text, /^openapi: 3\.0\.3/m);
  });
});
