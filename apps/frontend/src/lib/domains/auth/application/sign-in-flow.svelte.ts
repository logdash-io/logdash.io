import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { clearStoredPreview } from '$lib/domains/anonymous/infrastructure/preview-storage';
import {
  sessionService,
  type SessionProbe,
} from '$lib/domains/anonymous/infrastructure/session.service';
import { startOAuthLogin } from '$lib/domains/auth/application/start-oauth-login';
import {
  startOAuthPopup,
  type OAuthPopupHandle,
  type OAuthPopupOutcome,
} from '$lib/domains/auth/application/start-oauth-popup';
import {
  signInFailureMessage,
  type OAuthFailureReason,
} from '$lib/domains/auth/domain/oauth-popup-message';
import {
  oauthProviderName,
  type OAuthProvider,
} from '$lib/domains/auth/domain/oauth-provider';
import type { SignInRequest } from '$lib/domains/auth/domain/sign-in-request';
import { needsOnboarding } from '$lib/domains/onboarding/application/needs-onboarding';
import { createLogger } from '$lib/domains/shared/logger';
import { match } from 'ts-pattern';

export type SignInStep =
  | { kind: 'idle' }
  | { kind: 'waiting'; provider: OAuthProvider }
  | { kind: 'consent' }
  | { kind: 'busy'; label: string }
  | { kind: 'signed-in' };

const WELCOME_MS = 800;

const logger = createLogger('sign-in-flow', false);

export class SignInFlow {
  private _step = $state.raw<SignInStep>({ kind: 'idle' });
  private _error = $state<string | null>(null);
  private _handle: OAuthPopupHandle | null = null;
  private _request: SignInRequest | null = null;
  private _welcome: Promise<void> = Promise.resolve();
  private readonly _onLeave: () => void;

  public constructor(onLeave: () => void = () => {}) {
    this._onLeave = onLeave;
  }

  public get step(): SignInStep {
    return this._step;
  }

  public get error(): string | null {
    return this._error;
  }

  public get leaving(): boolean {
    return this._step.kind === 'busy' || this._step.kind === 'signed-in';
  }

  public get welcome(): Promise<void> {
    return this._welcome;
  }

  public async start(
    provider: OAuthProvider,
    request: SignInRequest,
  ): Promise<void> {
    if (this._step.kind !== 'idle') {
      return;
    }

    const handle = startOAuthPopup({
      provider,
      flow: request.flow,
      tier: request.tier,
    });

    this._handle = handle;
    this._request = request;
    this._error = null;
    this._step = { kind: 'waiting', provider };

    if (request.flow === 'claim') {
      window.logdash?.track('account_claim_started');
    }

    const outcome = await this._outcomeOf(handle);

    if (this._handle !== handle) {
      return;
    }

    this._handle = null;

    await match(outcome)
      .with({ kind: 'signed-in' }, () => this._signedIn(request))
      .with({ kind: 'failed' }, ({ reason }) => this._fail(reason, request))
      .with({ kind: 'blocked' }, () => this._redirect(provider, request))
      .with({ kind: 'cancelled' }, () => {
        this._step = { kind: 'idle' };
      })
      .exhaustive();
  }

  public reopen(): void {
    if (this._step.kind !== 'waiting' || !this._request) {
      return;
    }

    if (this._handle?.focus()) {
      return;
    }

    const { provider } = this._step;

    this.cancel();
    void this.start(provider, this._request);
  }

  public cancel(): void {
    const handle = this._handle;

    this._handle = null;
    handle?.cancel();

    if (this._step.kind === 'waiting') {
      this._step = { kind: 'idle' };
    }
  }

  public dismiss(): boolean {
    if (this.leaving) {
      return false;
    }

    this.cancel();
    this._error = null;

    return true;
  }

  public reset(): void {
    this.cancel();
    this._error = null;
    this._step = { kind: 'idle' };
  }

  public resume(): void {
    if (this.leaving) {
      this.reset();
    }
  }

  public finishConsent(): void {
    if (this._request) {
      void this._enter(this._request);
    }
  }

  private async _outcomeOf(
    handle: OAuthPopupHandle,
  ): Promise<OAuthPopupOutcome> {
    try {
      return await handle.outcome;
    } catch (error) {
      logger.error('The sign in window failed', error);

      return { kind: 'failed', reason: 'login-failed' };
    }
  }

  private async _signedIn(request: SignInRequest): Promise<void> {
    clearStoredPreview();

    const { user } = await this._readSession();

    if (needsOnboarding(user)) {
      this._step = { kind: 'consent' };
      return;
    }

    await this._enter(request);
  }

  private async _readSession(): Promise<SessionProbe> {
    try {
      return await sessionService.probeSession();
    } catch (error) {
      logger.error('Failed to read the signed in session', error);

      return { user: null };
    }
  }

  private _fail(reason: OAuthFailureReason, request: SignInRequest): void {
    this._error = signInFailureMessage(reason, request.flow);
    this._step = { kind: 'idle' };
  }

  private async _redirect(
    provider: OAuthProvider,
    request: SignInRequest,
  ): Promise<void> {
    this._step = {
      kind: 'busy',
      label: `Taking you to ${oauthProviderName(provider)}`,
    };

    try {
      await startOAuthLogin({
        provider,
        flow: request.flow,
        tier: request.tier,
        next_url: request.nextUrl,
      });
      clearStoredPreview();
      this._onLeave();
    } catch (error) {
      logger.error('Failed to start the sign in redirect', error);
      this._fail('login-failed', request);
    }
  }

  private async _enter(request: SignInRequest): Promise<void> {
    this._step = { kind: 'signed-in' };
    this._welcome = new Promise((done) => setTimeout(done, WELCOME_MS));
    this._onLeave();

    if (request.flow === 'claim') {
      window.location.assign(request.nextUrl);
      return;
    }

    await goto(resolve(request.nextUrl as '/app/domains'));
  }
}
