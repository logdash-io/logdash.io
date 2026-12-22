import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { setupSwagger } from '../../src/swagger/setup-swagger';

const DOCS_PATHS = [
  '/docs',
  '/docs/',
  '/docs/swagger-ui-init.js',
  '/docs-json',
  '/docs-json/',
  '/docs-yaml',
  '/DOCS',
  '/Docs/swagger-ui-init.js',
  '/DOCS-json',
  '/Docs-Json',
  '/DOCS-YAML',
];

describe('setupSwagger', () => {
  let app: INestApplication<App>;

  const start = async (password: string): Promise<void> => {
    const module = await Test.createTestingModule({}).compile();
    app = module.createNestApplication<INestApplication<App>>();
    setupSwagger(app, { username: 'admin', password });
    await app.listen(0, '127.0.0.1');
  };

  afterEach(async () => {
    await app.close();
  });

  it('asks for credentials on every docs path in any case', async () => {
    // given
    await start('docs-password');

    // when
    const statuses: Record<string, number> = {};
    for (const path of DOCS_PATHS) {
      statuses[path] = (await request(app.getHttpServer()).get(path)).status;
    }

    // then
    expect(statuses).toEqual(Object.fromEntries(DOCS_PATHS.map((path) => [path, 401])));
  });

  it('serves every docs path with the right credentials', async () => {
    // given
    await start('docs-password');

    // when
    const statuses: Record<string, number> = {};
    for (const path of DOCS_PATHS) {
      statuses[path] = (
        await request(app.getHttpServer()).get(path).auth('admin', 'docs-password')
      ).status;
    }

    // then
    expect(statuses).toEqual(Object.fromEntries(DOCS_PATHS.map((path) => [path, 200])));
  });

  it.each(['', undefined as unknown as string])(
    'keeps the docs off when the password is %p',
    async (password) => {
      // given
      await start(password);

      // when
      const statuses: Record<string, number> = {};
      for (const path of DOCS_PATHS) {
        statuses[path] = (await request(app.getHttpServer()).get(path).auth('admin', '')).status;
      }

      // then
      expect(statuses).toEqual(Object.fromEntries(DOCS_PATHS.map((path) => [path, 404])));
    },
  );
});
