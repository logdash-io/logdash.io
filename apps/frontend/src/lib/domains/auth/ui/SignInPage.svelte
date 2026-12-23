<script lang="ts">
  import { page } from '$app/state';
  import { signIn } from '$lib/domains/auth/application/sign-in.state.svelte';
  import { reportOAuthPopupFailure } from '$lib/domains/auth/application/start-oauth-popup';
  import {
    OAUTH_FAILURE_REASONS,
    signInFailureMessage,
  } from '$lib/domains/auth/domain/oauth-popup-message';
  import {
    readSignInRequest,
    signInTitle,
  } from '$lib/domains/auth/domain/sign-in-request';
  import { onMount } from 'svelte';
  import AuthPage from './AuthPage.svelte';
  import SignInPrompt from './SignInPrompt.svelte';

  const params = $derived(page.url.searchParams);
  const request = $derived(readSignInRequest(params));
  const reason = $derived(
    OAUTH_FAILURE_REASONS.find((known) => known === params.get('error')),
  );
  const error = $derived(
    reason ? signInFailureMessage(reason, request.flow) : null,
  );
  const notice = $derived(
    params.get('expired') === '1'
      ? 'Your temporary dashboard expired. Start a new one or sign in.'
      : null,
  );

  onMount(() => {
    reportOAuthPopupFailure(params.get('error'));
  });
</script>

<AuthPage label={signInTitle(request)}>
  <SignInPrompt flow={signIn.flow} {request} {notice} {error} />
</AuthPage>
