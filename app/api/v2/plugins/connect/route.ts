import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUser } from '@/lib/auth';
import { createLogger } from '@/lib/logger';
import { PluginManagerV2 } from '@/lib/server/plugin-manager-v2';
import { platformUrl } from '@/lib/utils/origins';

const logger = createLogger({ module: 'PluginConnectAPI' });

const ConnectBodySchema = z.object({
  plugin_key: z.string().min(1, 'plugin_key is required').max(100),
});

export async function POST(request: NextRequest) {
  const correlationId = request.headers.get('x-correlation-id') || crypto.randomUUID();
  const requestLogger = logger.child({ correlationId });

  try {
    // Authenticate
    const user = await getUser();
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // Validate input
    const parsed = ConnectBodySchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: 'Plugin key is required',
          details: process.env.NODE_ENV === 'development' ? parsed.error.flatten() : undefined,
        },
        { status: 400 }
      );
    }
    const { plugin_key } = parsed.data;

    requestLogger.info({ userId: user.id, pluginKey: plugin_key }, 'Initiating plugin OAuth connection');

    // Get plugin definition
    const pluginManager = await PluginManagerV2.getInstance();
    const pluginDef = pluginManager.getPluginDefinition(plugin_key);

    if (!pluginDef) {
      requestLogger.error({ pluginKey: plugin_key }, 'Plugin definition not found');
      return NextResponse.json(
        { success: false, error: 'Plugin not found' },
        { status: 404 }
      );
    }

    const authConfig = pluginDef.plugin.auth_config;

    if (!authConfig || !authConfig.auth_url) {
      requestLogger.error({ pluginKey: plugin_key }, 'Plugin does not support OAuth');
      return NextResponse.json(
        { success: false, error: 'Plugin does not support OAuth' },
        { status: 400 }
      );
    }

    // Build OAuth state (include user_id and plugin_key for callback)
    const state = JSON.stringify({
      user_id: user.id,
      plugin_key: plugin_key,
      timestamp: Date.now(),
    });

    // Build OAuth URL
    // The loaded definition already carries the resolved URI; the fallback is
    // built by the same resolver, so the two cannot name different hosts.
    const redirectUri = authConfig.redirect_uri || platformUrl(`/oauth/callback/${plugin_key}`);
    const scope = authConfig.required_scopes?.join(' ') || 'read_write';

    const authUrl = new URL(authConfig.auth_url);
    authUrl.searchParams.set('client_id', authConfig.client_id);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', scope);
    authUrl.searchParams.set('state', encodeURIComponent(state));

    // Google hands back a refresh token only when the request asks for offline
    // access, and only re-issues one when consent is granted again. Without
    // both, every Google connection made here received a one-hour access token
    // and nothing to renew it with: an hour later the plugin reported "connection
    // not found or expired", and reconnecting silently (Google skips a consent
    // screen it has already shown) produced another token with no refresh token.
    // That is also why the popup appeared to flash open and shut.
    //
    // The browser-side handler in lib/client/oauth-handler.ts has always sent
    // these; this route, which the Business OS channel cards use, did not.
    const isGoogle = authConfig.auth_type === 'oauth2_google';
    if (isGoogle) {
      authUrl.searchParams.set('access_type', 'offline');
      authUrl.searchParams.set('prompt', 'consent');
    }

    // Deliberately NOT logging authUrl: it carries client_id and the state parameter,
    // which embeds user_id. pluginKey is enough to trace a connection attempt.
    requestLogger.info({ userId: user.id, pluginKey: plugin_key }, 'OAuth URL generated');

    return NextResponse.json({
      success: true,
      authUrl: authUrl.toString(),
      pluginKey: plugin_key,
    });

  } catch (error) {
    requestLogger.error({ err: error }, 'Failed to initiate plugin connection');
    return NextResponse.json(
      { success: false, error: 'Failed to initiate connection' },
      { status: 500 }
    );
  }
}
