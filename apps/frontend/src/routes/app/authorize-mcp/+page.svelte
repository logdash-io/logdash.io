<script lang="ts">
  import { page } from '$app/state';
  import type { ConsentAccess } from '$lib/domains/app/personal-api-keys/domain/consent-access.js';
  import ClusterPicker from '$lib/domains/app/personal-api-keys/ui/ClusterPicker.svelte';
  import KeyIcon from '$lib/domains/shared/icons/KeyIcon.svelte';
  import SegmentedControl from '$lib/domains/shared/ui/components/SegmentedControl.svelte';
  import { Button } from '@logdash/hyper-ui/presentational';
  import { untrack } from 'svelte';
  import type { PageProps } from './$types';

  const { data, form }: PageProps = $props();

  const SCOPE_LABELS: Record<string, string> = {
    'webAnalytics:read': 'Read your analytics',
    'webAnalytics:write': 'Read your analytics and manage your saved insights',
    'logs:read': 'Read your logs',
  };

  const ACCESS_OPTIONS: { value: ConsentAccess['kind']; label: string }[] = [
    { value: 'all', label: 'All domains' },
    { value: 'clusters', label: 'Selected domains' },
  ];

  let accessKind = $state(untrack(() => form?.access.kind ?? 'all'));
  let selectedIds = $state(untrack(readSubmittedIds));

  const query = $derived(
    new URLSearchParams(
      [...page.url.searchParams].filter(([key]) => !key.startsWith('/')),
    ),
  );
  const canApprove = $derived(accessKind === 'all' || selectedIds.length > 0);

  const scopeLabel = (scope: string): string => SCOPE_LABELS[scope] ?? scope;

  function readSubmittedIds(): string[] {
    const access = form?.access;

    return data.domains
      .map(({ id }) => id)
      .filter((id) => access?.kind === 'clusters' && access.ids.includes(id));
  }
</script>

<svelte:head>
  <title>Authorize access | Logdash</title>
</svelte:head>

<div class="flex min-h-screen flex-col items-center justify-center gap-6 p-6">
  <div class="flex w-full max-w-md flex-col gap-5">
    <div class="flex flex-col items-center gap-3 text-center">
      <div class="bg-surface-150-bg rounded-lg p-3">
        <KeyIcon class="text-brand size-6 stroke-1" />
      </div>
      {#if data.consent}
        <h1 class="text-xl font-medium">
          Authorize {data.consent.clientName}
        </h1>
        <p class="text-fg-tertiary text-sm">
          {data.consent.clientName} wants to access your Logdash data.
        </p>
      {:else}
        <h1 class="text-xl font-medium">Authorize access</h1>
      {/if}
    </div>

    {#if data.consent}
      <form
        method="POST"
        action="?/approve&{query}"
        class="flex flex-col gap-5"
      >
        <input type="hidden" name="consentId" value={data.consent.consentId} />
        <input type="hidden" name="access" value={accessKind} />

        <div class="bg-surface-100-bg edge flex flex-col gap-2 rounded-lg p-4">
          {#each data.consent.scopes as scope (scope)}
            <p class="text-sm">{scopeLabel(scope)}</p>
          {/each}
          <SegmentedControl
            label="Access"
            options={ACCESS_OPTIONS}
            value={accessKind}
            onChange={(kind: ConsentAccess['kind']) => (accessKind = kind)}
          />
          {#if accessKind === 'clusters'}
            <ClusterPicker
              clusters={data.domains}
              bind:selectedIds
              name="clusterId"
            />
          {/if}
        </div>

        <p class="text-fg-tertiary text-center text-xs">
          The code returns to {data.consent.redirectHost}. You can revoke access
          from API keys at any time.
        </p>

        {#if form?.error}
          <p class="text-error text-sm" role="alert">{form.error}</p>
        {/if}

        <div class="flex flex-col gap-2">
          <Button type="submit" variant="primary" block disabled={!canApprove}>
            Approve
          </Button>
          <Button
            type="submit"
            formaction="?/deny&{query}"
            variant="ghost"
            block
          >
            Decline
          </Button>
        </div>
      </form>
    {:else}
      <p class="text-error text-center text-sm">{data.error}</p>
    {/if}
  </div>
</div>
