<script lang="ts">
  import SignInPage from '$lib/domains/auth/ui/SignInPage.svelte';
  import SeoMeta from '$lib/domains/shared/ui/SeoMeta.svelte';
</script>

<SeoMeta
  title="Sign In | Logdash"
  description="Sign in to Logdash to monitor your SaaS health. Access your logs, metrics, and uptime monitoring dashboard."
  keywords="logdash login, logdash sign in, saas monitoring dashboard"
  markdownTwin={false}
/>

<SignInPage />
