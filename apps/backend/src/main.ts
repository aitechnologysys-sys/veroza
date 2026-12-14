import { initializeSentry } from '@gitroom/nestjs-libraries/sentry/initialize.sentry';
initializeSentry('backend', true);
import compression from 'compression';

import { loadSwagger } from '@gitroom/helpers/swagger/load.swagger';
import { json } from 'express';
import { Runtime } from '@temporalio/worker';
Runtime.install({ shutdownSignals: [] });

process.env.TZ = 'UTC';

import cookieParser from 'cookie-parser';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { armStartupWatchdog } from '@gitroom/nestjs-libraries/helpers/startup.watchdog';
import { AppModule } from './app.module';

import { SubscriptionExceptionFilter } from '@gitroom/backend/services/auth/permissions/subscription.exception';
import { PostValidationExceptionFilter } from '@gitroom/backend/api/routes/posts.validation.exception';
import { HttpExceptionFilter } from '@gitroom/nestjs-libraries/services/exception.filter';
import { ConfigurationChecker } from '@gitroom/helpers/configuration/configuration.checker';
import { startMcp } from '@gitroom/nestjs-libraries/chat/start.mcp';
import {
  isMcpEnabled,
  logAutomationPolicyWarnings,
} from '@gitroom/helpers/utils/feature.flags';

// Same failure mode as the orchestrator: the backend hung twice on
// 2026-10-20, alive and `online` but never binding :3000.
const disarmWatchdog = armStartupWatchdog('backend');

async function start() {
  const app = await NestFactory.create(AppModule, {
    rawBody: true,
    cors: {
      ...(!process.env.NOT_SECURED ? { credentials: true } : {}),
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'auth',
        'showorg',
        'impersonate',
        'x-postiz-org',
        'x-postiz-include-deleted',
        'x-copilotkit-runtime-client-gql-version',
      ],
      exposedHeaders: [
        'reload',
        'onboarding',
        'activate',
        'x-copilotkit-runtime-client-gql-version',
        ...(process.env.NOT_SECURED ? ['auth', 'showorg', 'impersonate'] : []),
      ],
      origin: [
        process.env.FRONTEND_URL,
        'http://localhost:6274',
        ...(process.env.MAIN_URL ? [process.env.MAIN_URL] : []),
        // Optional: the Canva app calls the public API from its iframe origin
        // (browsers send it lowercase, e.g. https://app-aabbcc.canva-apps.com)
        ...(process.env.CANVA_APP_ORIGIN
          ? [
              process.env.CANVA_APP_ORIGIN.trim()
                .replace(/\/+$/, '')
                .toLowerCase(),
            ]
          : []),
      ],
    },
  });

  // The MCP server lets outside AI agents read channels and publish, so it is
  // off unless POSTARYX_ENABLE_MCP is "true" (docs/automation-feature-flags.md).
  // Off, none of its routes (/mcp, /mcp-oauth*, /sse, /message, .well-known)
  // are registered.
  if (isMcpEnabled()) {
    await startMcp(app);
  }

  // A switched-on automation that still reaches YouTube is logged loudly at
  // every start (docs/internal/automation-switch-off.md, section 6).
  logAutomationPolicyWarnings((message) =>
    Logger.warn(message, 'AutomationPolicy')
  );

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
    })
  );

  app.use(['/copilot/{*splat}', '/posts'], (req: any, res: any, next: any) => {
    json({ limit: '50mb' })(req, res, next);
  });

  app.use(cookieParser());
  app.use(compression());
  app.useGlobalFilters(new SubscriptionExceptionFilter());
  app.useGlobalFilters(new PostValidationExceptionFilter());
  app.useGlobalFilters(new HttpExceptionFilter());

  loadSwagger(app);

  const port = process.env.PORT || 3000;

  try {
    await app.listen(port);
    disarmWatchdog();

    // Keep idle connections open longer than the load balancer does (AWS ALB
    // idle timeout is 900s). Node's default of 5s lets the backend close a
    // connection the ALB is about to reuse, which the ALB returns as a 502.
    const server = app.getHttpServer();
    server.keepAliveTimeout = 905_000;
    server.headersTimeout = 906_000;
  } catch (e) {
    // A failed listen is fatal: the process would otherwise stay alive with no
    // HTTP server, which a process manager reads as healthy. Exit so it restarts.
    Logger.error(`Backend failed to start on port ${port}`, e);
    process.exit(1);
  }

  console.log('Backend started successfully on port ' + port);

  checkConfiguration(); // Do this last, so that users will see obvious issues at the end of the startup log without having to scroll up.

  Logger.log(`🚀 Backend is running on: http://localhost:${port}`);
}

function checkConfiguration() {
  const checker = new ConfigurationChecker();
  checker.readEnvFromProcess();
  checker.check();

  if (checker.hasIssues()) {
    for (const issue of checker.getIssues()) {
      Logger.warn(issue, 'Configuration issue');
    }

    Logger.warn('Configuration issues found: ' + checker.getIssuesCount());
  } else {
    Logger.log('Configuration check completed without any issues');
  }
}

start().catch((e) => {
  // Anything thrown before listen() (module init, DB/Temporal wiring) is fatal too.
  disarmWatchdog();
  Logger.error('Backend failed to bootstrap', e);
  process.exit(1);
});
