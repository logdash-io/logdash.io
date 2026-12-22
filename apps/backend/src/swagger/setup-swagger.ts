import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { NextFunction, Request, Response } from 'express';
import basicAuth from 'express-basic-auth';
import { swaggerDarkModeCSS } from './swagger-dark-mode';

const DOCS_PATH = /^\/docs(-json|-yaml)?(\/|$)/i;

export function isDocsPath(path: string): boolean {
  return DOCS_PATH.test(path);
}

export function setupSwagger(
  app: INestApplication,
  { username, password }: { username: string; password?: string },
): void {
  if (!password) {
    return;
  }

  const authenticate = basicAuth({
    users: { [username]: password },
    challenge: true,
    realm: 'LogDash API Documentation',
  });

  app.use((req: Request, res: Response, next: NextFunction) =>
    isDocsPath(req.path) ? authenticate(req as basicAuth.IBasicAuthedRequest, res, next) : next(),
  );

  const config = new DocumentBuilder()
    .addBearerAuth()
    .addApiKey({ type: 'apiKey', in: 'header', name: 'project-api-key' }, 'project-api-key')
    .setTitle('LogDash')
    .build();

  SwaggerModule.setup('docs', app, () => SwaggerModule.createDocument(app, config), {
    customCss: swaggerDarkModeCSS,
    customSiteTitle: 'LogDash API Documentation',
  });
}
