<script lang="ts">
  import type {
    SignInFlow,
    SignInStep,
  } from '$lib/domains/auth/application/sign-in-flow.svelte';
  import {
    oauthProviderName,
    type OAuthProvider,
  } from '$lib/domains/auth/domain/oauth-provider';
  import type { SignInRequest } from '$lib/domains/auth/domain/sign-in-request';
  import { readLastProvider } from '$lib/domains/auth/infrastructure/last-provider';
  import OnboardingConsentStep from '$lib/domains/onboarding/ui/OnboardingConsentStep.svelte';
  import GitHubIcon from '$lib/domains/shared/icons/GitHubIcon.svelte';
  import GoogleIcon from '$lib/domains/shared/icons/GoogleIcon.svelte';
  import { CheckIcon } from '@logdash/hyper-ui/icons';
  import { Badge, Button, Spinner } from '@logdash/hyper-ui/presentational';
  import type { Snippet } from 'svelte';
  import { cubicOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, type TransitionConfig } from 'svelte/transition';

  type Props = {
    flow: SignInFlow;
    request: SignInRequest;
    error?: string | null;
    header: Snippet;
    footer?: Snippet;
  };

  const { flow, request, error = null, header, footer }: Props = $props();

  const STEP_IN_MS = 220;
  const STEP_IN_DELAY_MS = 50;
  const STEP_OUT_MS = 140;
  const DASHBOARD_PATH = '/app/domains';

  const lastProvider = readLastProvider();
  const providerClass = ['gap-2', { 'max-sm:justify-start': lastProvider }];

  const step = $derived(flow.step);
  const message = $derived(flow.error ?? error);
  const stepKey = $derived(
    step.kind === 'busy' ? `busy:${step.label}` : step.kind,
  );
  const stepDelay = $derived(
    prefersReducedMotion.current ? 0 : STEP_IN_DELAY_MS,
  );
  const destination = $derived(
    request.nextUrl.startsWith(DASHBOARD_PATH)
      ? 'Opening your dashboard'
      : 'Taking you back',
  );

  function onContinue(provider: OAuthProvider): void {
    void flow.start(provider, request);
  }

  function onPageShow(event: PageTransitionEvent): void {
    if (event.persisted) {
      flow.resume();
    }
  }

  function fitHeight(content: HTMLElement): () => void {
    const frame = content.parentElement;
    const observer = new ResizeObserver(() => {
      if (frame) {
        frame.style.height = `${content.offsetHeight}px`;
      }
    });

    observer.observe(content);

    return () => observer.disconnect();
  }

  function stepOut(node: HTMLElement): TransitionConfig {
    node.style.position = 'absolute';
    node.style.insetInline = '0';
    node.style.top = '0';

    return fade(node, { duration: STEP_OUT_MS, easing: cubicOut });
  }
</script>

<svelte:window onpageshow={onPageShow} />

<div
  class="overflow-hidden transition-[height] duration-320 ease-[cubic-bezier(0.25,1,0.5,1)] motion-reduce:transition-none"
>
  <div class="relative" {@attach fitHeight}>
    {#key stepKey}
      <div
        in:fade={{ duration: STEP_IN_MS, delay: stepDelay, easing: cubicOut }}
        out:stepOut
      >
        {@render stepView(step)}
      </div>
    {/key}
  </div>
</div>

{#snippet stepView(current: SignInStep)}
  {#if current.kind === 'idle'}
    {@render choose()}
  {:else if current.kind === 'waiting'}
    {@render waiting(current.provider)}
  {:else if current.kind === 'consent'}
    <div class="p-6">
      <OnboardingConsentStep oncomplete={() => flow.finishConsent()} />
    </div>
  {:else if current.kind === 'busy'}
    {@render busy(current.label)}
  {:else if current.kind === 'signed-in'}
    {@render signedIn()}
  {/if}
{/snippet}

{#snippet choose()}
  <div class="flex flex-col gap-6 p-6">
    {@render header()}

    {#if message}
      <p class="text-error text-sm leading-relaxed text-pretty" role="alert">
        {message}
      </p>
    {/if}

    <div class="flex flex-col gap-2">
      <Button
        variant="primary"
        block
        class={providerClass}
        onclick={() => onContinue('github')}
      >
        <GitHubIcon class="size-4" />
        Continue with GitHub
        {@render lastUsed('github')}
      </Button>

      <Button block class={providerClass} onclick={() => onContinue('google')}>
        <GoogleIcon class="size-4" />
        Continue with Google
        {@render lastUsed('google')}
      </Button>

      {@render footer?.()}
    </div>
  </div>
{/snippet}

{#snippet lastUsed(provider: OAuthProvider)}
  {#if provider === lastProvider}
    <Badge size="sm" class="absolute right-2.5 max-[22rem]:sr-only">
      Last used
    </Badge>
  {/if}
{/snippet}

{#snippet waiting(provider: OAuthProvider)}
  <div class="flex flex-col items-center gap-5 px-6 py-8 text-center">
    <Spinner size="sm" class="text-fg-tertiary" aria-hidden="true" />

    <div class="flex flex-col gap-1.5" role="status">
      <h2 class="text-base font-medium text-balance">
        Finish in the {oauthProviderName(provider)} window
      </h2>
      <p class="text-fg-tertiary text-sm">This page stays right here.</p>
    </div>

    <div class="flex items-center gap-1">
      <Button variant="ghost" size="sm" onclick={() => flow.reopen()}>
        Reopen
      </Button>
      <Button variant="ghost" size="sm" onclick={() => flow.cancel()}>
        Cancel
      </Button>
    </div>
  </div>
{/snippet}

{#snippet busy(label: string)}
  <div
    class="flex flex-col items-center gap-5 px-6 py-8 text-center"
    role="status"
  >
    <Spinner size="sm" class="text-fg-tertiary" aria-hidden="true" />
    <h2 class="text-base font-medium">{label}</h2>
  </div>
{/snippet}

{#snippet signedIn()}
  <div
    class="flex flex-col items-center gap-4 px-6 py-8 text-center"
    role="status"
  >
    <CheckIcon class="text-success size-6" />
    <div class="flex flex-col gap-1.5">
      <h2 class="text-base font-medium">You are in</h2>
      <p class="text-fg-tertiary text-sm">{destination}</p>
    </div>
  </div>
{/snippet}
