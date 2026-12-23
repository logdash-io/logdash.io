<script lang="ts">
  import { anonymousPreviewState } from '$lib/domains/anonymous/application/anonymous-preview.state.svelte';
  import { getStatusFromPings } from '$lib/domains/app/projects/application/get-status-from-pings';
  import { toChartPings } from '$lib/domains/app/projects/application/monitor-pings';
  import SignInCard from '$lib/domains/auth/ui/SignInCard.svelte';
  import SignInSteps from '$lib/domains/auth/ui/SignInSteps.svelte';
  import { match } from 'ts-pattern';
  import { heroClaim } from './hero-claim.svelte';

  type LiveStatus = {
    dotClass: string;
    text: string;
  };

  const NUDGE_DELAY_MS = 1_200;

  const host = $derived(anonymousPreviewState.previewHost ?? 'your app');
  const title = $derived(`Keep watching ${host}`);

  const nudgeKey = $derived.by(() => {
    const preview = anonymousPreviewState.preview;

    if (
      !preview ||
      !heroClaim.eligible ||
      !anonymousPreviewState.pings.length
    ) {
      return null;
    }

    return preview.monitorId;
  });

  const pings = $derived(toChartPings(anonymousPreviewState.pings));
  const status = $derived(getStatusFromPings(pings));
  const alertMoment = $derived(
    status === 'down' ? 'it is back up' : 'it goes down',
  );
  const claimLine = $derived(
    heroClaim.trialName
      ? `Claim this dashboard, then start your ${heroClaim.trialName} trial.`
      : 'Claim this dashboard with a free account.',
  );

  const live = $derived.by<LiveStatus>(() => {
    const last = pings.at(-1);

    if (!last) {
      return {
        dotClass: 'bg-idle',
        text: 'Waiting for the first check',
      };
    }

    return match(status)
      .with('down', () => ({
        dotClass: 'bg-error',
        text: last.statusCode
          ? `${host} is down · ${last.statusCode}`
          : `${host} is not answering`,
      }))
      .with('degraded', () => ({
        dotClass: 'bg-warning',
        text: `${host} is unstable · ${last.responseTimeMs} ms`,
      }))
      .otherwise(() => ({
        dotClass: 'bg-success',
        text: `${host} is up · ${last.responseTimeMs} ms`,
      }));
  });

  $effect(() => {
    const key = nudgeKey;

    if (!key) {
      return;
    }

    const timer = setTimeout(() => heroClaim.nudge(key), NUDGE_DELAY_MS);

    return () => clearTimeout(timer);
  });

  function onNotNow(): void {
    heroClaim.hide();
  }
</script>

<SignInCard visible={heroClaim.visible} label={title} onescape={onNotNow}>
  <SignInSteps flow={heroClaim.flow} request={heroClaim.request}>
    {#snippet header()}
      <div class="flex flex-col gap-2">
        <span class="text-fg-tertiary flex items-center gap-2 text-xs">
          <span
            class={['size-1.5 shrink-0 rounded-full', live.dotClass]}
          ></span>
          <span class="truncate tabular-nums">{live.text}</span>
        </span>

        <h2
          class="text-2xl font-semibold tracking-tight text-balance wrap-break-word"
        >
          {title}
        </h2>

        <p class="text-fg-tertiary text-sm leading-relaxed text-pretty">
          {claimLine} We keep checking it and tell you the moment {alertMoment}.
        </p>
      </div>
    {/snippet}

    {#snippet footer()}
      <button
        type="button"
        class="text-fg-muted hover:text-fg-secondary focus-visible:outline-brand mx-auto mt-2 rounded-md px-1 py-1 text-sm transition-ink duration-150 focus-visible:outline-2"
        onclick={onNotNow}
      >
        Not now
      </button>
    {/snippet}
  </SignInSteps>
</SignInCard>
