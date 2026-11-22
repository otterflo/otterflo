import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { ENV } from './config/config.module.js';
import type { Env } from './config/lib/env.js';

// Better Auth reads raw request bodies at /api/auth; AuthRoutesModule parses the rest.
const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
const env = app.get<Env>(ENV);
configureApp(app, env);
await app.listen(env.API_PORT);
Logger.log(`Listening on port ${env.API_PORT}; public URL ${env.API_PUBLIC_URL}`, 'Bootstrap');
