<script lang="ts">
  import type { Snippet } from 'svelte';
  import { cubicOut, quintOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, type TransitionConfig } from 'svelte/transition';

  type Props = {
    visible: boolean;
    label: string;
    onescape?: () => void;
    onscrim?: () => void;
    children: Snippet;
  };

  const { visible, label, onescape, onscrim, children }: Props = $props();

  const SCRIM_IN_MS = 320;
  const SCRIM_OUT_MS = 220;
  const CARD_IN_MS = 460;
  const CARD_IN_DELAY_MS = 60;
  const CARD_OUT_MS = 200;
  const CARD_RISE_PX = 24;
  const CARD_SINK_PX = 8;
  const CARD_IN_SCALE = 0.98;
  const REDUCED_MS = 120;

  let returnFocus: HTMLElement | null = null;

  $effect(() => {
    if (visible) {
      return;
    }

    const target = returnFocus;

    returnFocus = null;

    if (target?.isConnected) {
      target.focus({ preventScroll: true });
    }
  });

  function onKeydown(event: KeyboardEvent): void {
    if (
      event.key !== 'Escape' ||
      event.defaultPrevented ||
      !visible ||
      !onescape
    ) {
      return;
    }

    event.preventDefault();
    onescape();
  }

  function holdFocus(node: HTMLElement): void {
    const active = document.activeElement;

    returnFocus =
      active instanceof HTMLElement && !node.contains(active) ? active : null;
    node.focus({ preventScroll: true });
  }

  function cardIn(node: Element): TransitionConfig {
    if (prefersReducedMotion.current) {
      return fade(node, { duration: REDUCED_MS, easing: cubicOut });
    }

    return {
      duration: CARD_IN_MS,
      delay: CARD_IN_DELAY_MS,
      easing: quintOut,
      css: (t, u) =>
        `opacity: ${t}; transform: translateY(${u * CARD_RISE_PX}px) scale(${1 - u * (1 - CARD_IN_SCALE)})`,
    };
  }

  function cardOut(node: Element): TransitionConfig {
    if (prefersReducedMotion.current) {
      return fade(node, { duration: REDUCED_MS, easing: cubicOut });
    }

    return {
      duration: CARD_OUT_MS,
      easing: cubicOut,
      css: (t, u) =>
        `opacity: ${t}; transform: translateY(${u * CARD_SINK_PX}px)`,
    };
  }
</script>

<svelte:window onkeydown={onKeydown} />

{#if visible}
  <div class="fixed inset-0 z-10 flex overflow-y-auto overscroll-contain p-4">
    <div
      class="bg-surface-root-bg/70 fixed inset-0"
      aria-hidden="true"
      onclick={onscrim}
      in:fade|global={{ duration: SCRIM_IN_MS, easing: cubicOut }}
      out:fade={{ duration: SCRIM_OUT_MS, easing: cubicOut }}
    ></div>

    <div
      class="bg-surface-elevated-bg relative m-auto w-[calc(100vw-2rem)] max-w-md shrink-0 overflow-hidden rounded-2xl shadow-[0_12px_24px_-16px_rgba(0,0,0,0.6)] ring-1 ring-surface-elevated-border outline-none [view-transition-name:sign-in-card]"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      tabindex="-1"
      in:cardIn|global
      out:cardOut
      {@attach holdFocus}
    >
      {@render children()}
    </div>
  </div>
{/if}
