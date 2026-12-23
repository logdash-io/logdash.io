<script lang="ts">
  import { anonymousPreviewState } from '$lib/domains/anonymous/application/anonymous-preview.state.svelte';
  import HeroDashboard from '$lib/landing/hero/HeroDashboard.svelte';
  import { onMount, type Snippet } from 'svelte';
  import SignInCard from './SignInCard.svelte';

  type Props = {
    label: string;
    children: Snippet;
  };

  const { label, children }: Props = $props();

  onMount(() => {
    anonymousPreviewState.init();

    return () => anonymousPreviewState.destroy();
  });
</script>

<div
  data-app-frame
  class="bg-surface-root-bg text-fg-default flex h-dvh w-full overflow-hidden"
>
  <HeroDashboard covered />

  <SignInCard visible {label} {children} />
</div>
