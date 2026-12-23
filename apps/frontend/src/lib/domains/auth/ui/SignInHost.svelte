<script lang="ts">
  import { beforeNavigate, onNavigate } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { signIn } from '$lib/domains/auth/application/sign-in.state.svelte';
  import {
    readSignInRequest,
    signInTitle,
  } from '$lib/domains/auth/domain/sign-in-request';
  import Modal from '$lib/domains/shared/ui/Modal.svelte';
  import { HERO_SHOWCASE_ID } from '$lib/landing/hero/hero-anchors';
  import { flushSync } from 'svelte';
  import SignInPrompt from './SignInPrompt.svelte';

  type Props = {
    landing: boolean;
  };

  const { landing }: Props = $props();

  const AUTH_PATH = resolve('/app/auth');

  let surface = $state<'hero' | 'frame' | 'modal'>('hero');

  const idle = $derived(signIn.flow.step.kind === 'idle');

  beforeNavigate((navigation) => {
    const { from, to, type, willUnload, cancel } = navigation;

    if (
      willUnload ||
      (type !== 'link' && type !== 'goto') ||
      to?.url.pathname !== AUTH_PATH ||
      from?.url.pathname === AUTH_PATH
    ) {
      return;
    }

    cancel();
    surface = nearestSurface();
    signIn.open(
      readSignInRequest(to.url.searchParams),
      type === 'link' ? linkOf(navigation.event) : null,
    );
  });

  onNavigate((navigation) => {
    if (!signIn.visible && signIn.flow.step.kind !== 'signed-in') {
      return;
    }

    return reveal(navigation.complete);
  });

  function nearestSurface(): 'hero' | 'frame' | 'modal' {
    if (!landing) {
      return 'modal';
    }

    return document.getElementById(HERO_SHOWCASE_ID) ? 'hero' : 'frame';
  }

  function linkOf(event: Event): HTMLElement | null {
    return event.target instanceof Element ? event.target.closest('a') : null;
  }

  async function reveal(complete: Promise<void>): Promise<void> {
    await signIn.flow.welcome;

    if (!document.startViewTransition) {
      leave();
      return;
    }

    const { promise: captured, resolve: onCaptured } =
      Promise.withResolvers<void>();

    document.startViewTransition(async () => {
      leave();
      onCaptured();
      await Promise.allSettled([complete]);
    });

    await captured;
  }

  function leave(): void {
    signIn.reset();
    surface = 'hero';
    flushSync();
  }

  function onFrameClosed(): void {
    surface = 'hero';
  }
</script>

{#if surface === 'frame'}
  {#await import('$lib/landing/hero/HeroShowcase.svelte') then { default: HeroShowcase }}
    <HeroShowcase onclosed={onFrameClosed} />
  {/await}
{:else if surface === 'modal' && signIn.request}
  <Modal
    isOpen={signIn.visible}
    onClose={() => signIn.close()}
    dismissible={idle}
    class="w-full max-w-md overflow-hidden"
    aria-label={signInTitle(signIn.request)}
  >
    <SignInPrompt
      flow={signIn.flow}
      request={signIn.request}
      onclose={() => signIn.close()}
    />
  </Modal>
{/if}

<style>
  :global(::view-transition-old(root)),
  :global(::view-transition-new(root)) {
    animation-duration: 520ms;
  }

  :global(::view-transition-old(sign-in-card)) {
    animation: sign-in-lift 260ms cubic-bezier(0.19, 1, 0.22, 1) both;
  }

  @keyframes -global-sign-in-lift {
    to {
      opacity: 0;
      transform: scale(1.04);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    :global(::view-transition-old(root)),
    :global(::view-transition-new(root)),
    :global(::view-transition-old(sign-in-card)) {
      animation-duration: 120ms;
    }

    @keyframes -global-sign-in-lift {
      to {
        opacity: 0;
      }
    }
  }
</style>
