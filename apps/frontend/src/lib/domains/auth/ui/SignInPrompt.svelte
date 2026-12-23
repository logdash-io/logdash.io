<script lang="ts">
  import { resolve } from '$app/paths';
  import type { SignInFlow } from '$lib/domains/auth/application/sign-in-flow.svelte';
  import {
    signInTitle,
    type SignInRequest,
  } from '$lib/domains/auth/domain/sign-in-request';
  import { PAYMENT_PLANS } from '$lib/domains/shared/payment-plans.const';
  import { HERO_URL_INPUT_ID } from '$lib/landing/hero/hero-anchors';
  import { CloseIcon } from '@logdash/hyper-ui/icons';
  import { Alert, Button } from '@logdash/hyper-ui/presentational';
  import SignInSteps from './SignInSteps.svelte';

  type Props = {
    flow: SignInFlow;
    request: SignInRequest;
    notice?: string | null;
    error?: string | null;
    onclose?: () => void;
    onstartfresh?: (event: MouseEvent) => void;
  };

  const {
    flow,
    request,
    notice = null,
    error = null,
    onclose,
    onstartfresh,
  }: Props = $props();

  const claiming = $derived(request.flow === 'claim');
  const planName = $derived(
    PAYMENT_PLANS.find((plan) => plan.tier === request.tier)?.name,
  );
  const line = $derived.by(() => {
    if (!claiming) {
      return 'Your dashboard is one click away.';
    }

    return planName
      ? `Claim it with a free account, then start your ${planName} trial.`
      : 'Claim it with a free account. Your monitors, logs and metrics stay.';
  });
</script>

<SignInSteps {flow} {request} {error}>
  {#snippet header()}
    <div class="flex flex-col gap-2 pr-8">
      <h2 class="text-2xl font-semibold tracking-tight text-balance">
        {signInTitle(request)}
      </h2>
      <p class="text-fg-tertiary text-sm leading-relaxed text-pretty">
        {line}
      </p>
    </div>

    {#if notice}
      <Alert variant="warning" role="status">{notice}</Alert>
    {/if}
  {/snippet}

  {#snippet footer()}
    {#if !claiming}
      <!-- eslint-disable svelte/no-navigation-without-resolve -->
      <a
        href={`${resolve('/')}#${HERO_URL_INPUT_ID}`}
        class="text-fg-muted hover:text-fg-secondary focus-visible:outline-brand mx-auto mt-2 rounded-md px-1 py-1 text-center text-sm transition-ink duration-150 focus-visible:outline-2"
        onclick={onstartfresh}
      >
        New here? Start with your website URL
      </a>
      <!-- eslint-enable svelte/no-navigation-without-resolve -->
    {/if}

    <Button
      href={onclose ? undefined : resolve('/')}
      onclick={onclose}
      variant="ghost"
      size="sm"
      shape="circle"
      class="absolute top-4 right-4"
      aria-label={onclose ? 'Close' : 'Back to site'}
    >
      <CloseIcon class="size-4" />
    </Button>
  {/snippet}
</SignInSteps>
