import type { SignInRequest } from '$lib/domains/auth/domain/sign-in-request';
import { SignInFlow } from './sign-in-flow.svelte';

class SignInState {
  public readonly flow = new SignInFlow();
  private _visible = $state(false);
  private _request = $state.raw<SignInRequest | null>(null);
  private _opener: HTMLElement | null = null;

  public get visible(): boolean {
    return this._visible;
  }

  public get request(): SignInRequest | null {
    return this._request;
  }

  public get opener(): HTMLElement | null {
    return this._opener;
  }

  public open(request: SignInRequest, opener: HTMLElement | null): void {
    this._request = request;
    this._opener = opener;
    this._visible = true;
  }

  public close(): void {
    if (this.flow.dismiss()) {
      this._visible = false;
    }
  }

  public reset(): void {
    this.flow.reset();
    this._visible = false;
  }
}

export const signIn = new SignInState();
