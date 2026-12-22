<script lang="ts">
  import type { Cluster } from '$lib/domains/app/clusters/domain/cluster.js';
  import { Checkbox } from '@logdash/hyper-ui/presentational';

  type Props = {
    clusters: Pick<Cluster, 'id' | 'name'>[];
    selectedIds: string[];
    name?: string;
  };

  let { clusters, selectedIds = $bindable(), name }: Props = $props();

  function onToggle(id: string): void {
    selectedIds = selectedIds.includes(id)
      ? selectedIds.filter((value) => value !== id)
      : [...selectedIds, id];
  }
</script>

<div
  class="bg-surface-50-bg edge mt-1 flex max-h-40 flex-col gap-1 overflow-y-auto rounded-lg p-2"
  role="group"
  aria-label="Domains"
>
  {#if clusters.length === 0}
    <p class="text-fg-tertiary p-1 text-sm">No domains yet.</p>
  {/if}
  {#each clusters as cluster (cluster.id)}
    <label class="flex items-center gap-2 p-1 text-sm">
      <Checkbox
        {name}
        value={cluster.id}
        checked={selectedIds.includes(cluster.id)}
        onchange={() => onToggle(cluster.id)}
      />
      {cluster.name}
    </label>
  {/each}
</div>
