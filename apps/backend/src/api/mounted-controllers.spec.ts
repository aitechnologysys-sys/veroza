// Guard for the YouTube verification promise: outside of the post editor
// nothing may publish. Pins which controllers the API mounts, which ones the
// session check covers, and every route a caller can reach without logging in,
// so an upstream merge that adds any of them fails here.
import 'reflect-metadata';
// These modules pull in ESM packages Jest can't load (jsdom through
// isomorphic-dompurify, Mastra); only the classes and their metadata matter here.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));
jest.mock('@gitroom/nestjs-libraries/chat/mcp.relay.service', () => ({
  McpRelayService: class McpRelayService {},
}));
jest.mock('@ag-ui/mastra', () => ({ MastraAgent: class {} }));
jest.mock('@gitroom/nestjs-libraries/chat/mastra.service', () => ({
  MastraService: class MastraService {},
}));
jest.mock('@mastra/core/di', () => ({ RequestContext: class {} }));

const FLAGS = [
  'PUBLIC_API_ENABLED',
  'AI_AGENT_ENABLED',
  'WEBHOOKS_ENABLED',
  'REPEAT_POSTS_ENABLED',
  'CLIPPING_ENABLED',
];

// Flags are read when a module is imported, so each case loads a fresh copy.
const load = (path: string, exportName: string, flagsOn: boolean) => {
  const saved = { ...process.env };
  for (const flag of FLAGS) {
    if (flagsOn) process.env[flag] = 'true';
    else delete process.env[flag];
  }
  delete process.env.MCP_ONLY;
  let loaded: any;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    loaded = require(path)[exportName];
  });
  process.env = saved;
  return loaded;
};

const mountedNames = (Module: any): string[] =>
  Reflect.getMetadata('controllers', Module)
    .map((controller: { name: string }) => controller.name)
    .sort();

// Which middleware each module binds, and to which controllers.
const middlewareOf = (Module: any) => {
  const bindings: Record<string, string[]> = {};
  const consumer: any = {
    apply: (middleware: { name: string }) => ({
      forRoutes: (...controllers: { name: string }[]) => {
        bindings[middleware.name] = controllers.map((c) => c.name).sort();
        return consumer;
      },
    }),
  };
  new Module().configure(consumer);
  return bindings;
};

const AUTHENTICATED_TODAY = [
  'UsersController',
  'TwoStepController',
  'AnalyticsController',
  'IntegrationsController',
  'SettingsController',
  'PostsController',
  'MediaController',
  'ClippingController',
  'BillingController',
  'NotificationsController',
  'CopilotController',
  'WebhookController',
  'SignatureController',
  'AutopostController',
  'SetsController',
  'ThirdPartyController',
  'OAuthAppController',
  'ApprovedAppsController',
  'OAuthAuthorizedController',
  'AnnouncementsController',
  'AdminController',
];

const UNAUTHENTICATED_TODAY = [
  'RootController',
  'PaymentController',
  'StripeController',
  'PolarController',
  'AuthController',
  'PublicController',
  'MonitorController',
  'EnterpriseController',
  'NoAuthIntegrationsController',
  'MetaController',
  'OAuthController',
  'MediaWidgetController',
  'ClippingWidgetController',
];

// What a default deployment (no flag set) serves: first-party controllers only.
const DEFAULT_MOUNTED = [
  'UsersController',
  'TwoStepController',
  'AnalyticsController',
  'IntegrationsController',
  'SettingsController',
  'PostsController',
  'MediaController',
  'BillingController',
  'NotificationsController',
  'CopilotController',
  'SignatureController',
  'AutopostController',
  'SetsController',
  'ThirdPartyController',
  'AnnouncementsController',
  'AdminController',
  'RootController',
  'PaymentController',
  'StripeController',
  'PolarController',
  'AuthController',
  'PublicController',
  'MonitorController',
  'NoAuthIntegrationsController',
  'MetaController',
  'MediaWidgetController',
];

describe('controllers the API mounts', () => {
  const api = (flagsOn: boolean) =>
    load('@gitroom/backend/api/api.module', 'ApiModule', flagsOn);

  it("all flags on mount today's controllers with today's middleware", () => {
    const ApiModule = api(true);

    expect(mountedNames(ApiModule)).toEqual(
      [...AUTHENTICATED_TODAY, ...UNAUTHENTICATED_TODAY].sort()
    );
    expect(middlewareOf(ApiModule)).toEqual({
      AuthMiddleware: [...AUTHENTICATED_TODAY].sort(),
      UploadWidgetAuthMiddleware: ['MediaWidgetController'],
      ClippingWidgetAuthMiddleware: ['ClippingWidgetController'],
    });
  }, 60000);

  it('default flags mount only first-party controllers, and no middleware covers the rest, so they 404', () => {
    const ApiModule = api(false);

    expect(mountedNames(ApiModule)).toEqual([...DEFAULT_MOUNTED].sort());
    expect(middlewareOf(ApiModule)).toEqual({
      AuthMiddleware: AUTHENTICATED_TODAY.filter((name) =>
        DEFAULT_MOUNTED.includes(name)
      ).sort(),
      UploadWidgetAuthMiddleware: ['MediaWidgetController'],
    });
  }, 60000);
});

describe('the feature filter', () => {
  it('drops only the controllers of features that are off', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { withoutDisabledFeatures } = require('@gitroom/backend/api/feature.controllers');
    const features = {
      publicApi: false,
      aiAgent: false,
      webhooks: false,
      repeatPosts: false,
      clipping: true,
    };
    const groups = { webhooks: ['hooks'], clipping: ['clips'] };

    expect(withoutDisabledFeatures(['posts', 'hooks', 'clips'], features, groups)).toEqual([
      'posts',
      'clips',
    ]);
  }, 60000);
});

describe('public API module', () => {
  const publicApi = (flagsOn: boolean) =>
    load('@gitroom/backend/public-api/public.api.module', 'PublicApiModule', flagsOn);

  it('switched-off public API has no routes and no key check, so calls 404', () => {
    const PublicApiModule = publicApi(false);

    expect(mountedNames(PublicApiModule)).toEqual([]);
    expect(middlewareOf(PublicApiModule)).toEqual({});
  }, 60000);

  it('public API on mounts it as today', () => {
    const PublicApiModule = publicApi(true);

    expect(mountedNames(PublicApiModule)).toEqual(['PublicIntegrationsController']);
    expect(middlewareOf(PublicApiModule)).toEqual({
      PublicAuthMiddleware: ['PublicIntegrationsController'],
    });
  }, 60000);
});

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'ALL', 'OPTIONS', 'HEAD', 'SEARCH'];
const NO_LOGIN_FILES: Record<string, string> = {
  RootController: 'root.controller',
  AuthController: 'auth.controller',
  PublicController: 'public.controller',
  MonitorController: 'monitor.controller',
  NoAuthIntegrationsController: 'no.auth.integrations.controller',
  MetaController: 'meta.controller',
  PaymentController: 'payment.controller',
  StripeController: 'stripe.controller',
  PolarController: 'polar.controller',
};

const routesOf = (name: string, file: string) => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const controller = require(`@gitroom/backend/api/routes/${file}`)[name];
  const base = Reflect.getMetadata('path', controller);
  return Object.getOwnPropertyNames(controller.prototype).flatMap((key) => {
    const handler = controller.prototype[key];
    const path = key === 'constructor' ? undefined : Reflect.getMetadata('path', handler);
    const method = Reflect.getMetadata('method', handler);
    if (path === undefined || method === undefined) {
      return [];
    }
    return [`${METHODS[method]} ${`/${base}/${path}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1')}`];
  });
};

describe('routes anyone can call without logging in', () => {
  it('none of them is a new way to create or publish a post', () => {
    const routes = Object.entries(NO_LOGIN_FILES).flatMap(([name, file]) => routesOf(name, file));

    expect(routes.sort()).toEqual([
      'GET /',
      'GET /auth/can-register',
      'GET /auth/farcaster/signer',
      'GET /auth/oauth-mobile-callback',
      'GET /auth/oauth/:provider',
      'GET /integrations',
      'GET /meta/data-deletion/status/:code',
      'GET /monitor/queue/:name',
      'GET /public/founding-seats',
      'GET /public/posts/:id',
      'GET /public/posts/:id/approval',
      'GET /public/posts/:id/comments',
      'GET /public/stream',
      'POST /auth/activate',
      'POST /auth/farcaster/signer',
      'POST /auth/forgot',
      'POST /auth/forgot-return',
      'POST /auth/login',
      'POST /auth/login/code',
      'POST /auth/oauth/:provider/exists',
      'POST /auth/oauth/:provider/redirect',
      'POST /auth/register',
      'POST /auth/resend-activation',
      'POST /integrations/extension-refresh',
      'POST /integrations/public/provider/:id/connect',
      'POST /integrations/social-connect/:integration',
      'POST /meta/:app/data-deletion',
      'POST /meta/:app/deauthorize',
      'POST /payment-webhook,/api/payment-webhook',
      'POST /payment/:provider',
      // writes to the shared inspiration list only, never to a channel (D13)
      'POST /public/agent',
      'POST /public/modify-subscription',
      'POST /public/posts/:id/approval',
      'POST /public/posts/:id/comments',
      'POST /public/t',
      'POST /stripe',
    ]);
  }, 60000);
});
