<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import AuthPage from '$lib/domains/auth/ui/AuthPage.svelte';
  import OnboardingConsentStep from './OnboardingConsentStep.svelte';

  type Props = {
    nextUrl: string;
  };

  let { nextUrl }: Props = $props();

  async function onComplete(): Promise<void> {
    if (!nextUrl.startsWith('/app')) {
      window.location.assign(nextUrl);

      return;
    }

    await goto(resolve(nextUrl as '/app/domains'), { invalidateAll: true });
  }
</script>

<AuthPage label="One last thing">
  <div class="p-6">
    <OnboardingConsentStep oncomplete={onComplete} />
  </div>
</AuthPage>
