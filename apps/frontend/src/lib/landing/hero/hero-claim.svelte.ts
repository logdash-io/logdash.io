import { page } from '$app/state';
import { anonymousPreviewState } from '$lib/domains/anonymous/application/anonymous-preview.state.svelte';
import { SignInFlow } from '$lib/domains/auth/application/sign-in-flow.svelte';
import type { SignInRequest } from '$lib/domains/auth/domain/sign-in-request';
import {
  PAYMENT_PLANS,
  trialTier,
} from '$lib/domains/shared/payment-plans.const';
import type { UserTier } from '$lib/domains/shared/types';

class HeroClaimState {
  public readonly flow = new SignInFlow(() =>
    anonymousPreviewState.handOffPreview(),
  );
  private _open = $state(false);
  private _nudged = new Set<string>();

  public get eligible(): boolean {
    return (
      anonymousPreviewState.phase === 'previewing' &&
      anonymousPreviewState.preview?.anonymous !== false
    );
  }

  public get visible(): boolean {
    return this._open && this.eligible;
  }

  public get request(): SignInRequest {
    const clusterId = anonymousPreviewState.preview?.clusterId;

    return {
      flow: 'claim',
      tier: this.trialTier,
      nextUrl: clusterId
        ? `/app/domains/${clusterId}/uptime?claimed=1`
        : '/app/domains?claimed=1',
    };
  }

  public get trialTier(): UserTier | undefined {
    return trialTier(page.url.searchParams.get('tier'));
  }

  public get trialName(): string | undefined {
    const tier = this.trialTier;

    return PAYMENT_PLANS.find((plan) => plan.tier === tier)?.name;
  }

  public nudge(key: string): void {
    if (this._nudged.has(key)) {
      return;
    }

    this._nudged.add(key);
    this.show();
  }

  public show(): void {
    if (this._open || !this.eligible) {
      return;
    }

    this._open = true;
  }

  public hide(): void {
    if (this.flow.dismiss()) {
      this._open = false;
    }
  }
}

export const heroClaim = new HeroClaimState();
