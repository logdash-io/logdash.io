import axios, {
  isAxiosError,
  type AxiosInstance,
  type AxiosRequestConfig,
  type AxiosResponse,
} from 'axios';
import { RoutePath } from '$lib/domains/shared/route-path';
import { envConfig } from '$lib/domains/shared/utils/env-config';

export type HttpRequestOptions = Omit<AxiosRequestConfig, 'url' | 'method'>;

export class HttpClient {
  private axiosInstance: AxiosInstance;
  private unauthorizedHandlers: (() => void)[] = [];

  constructor(baseURL: string) {
    this.axiosInstance = axios.create({
      baseURL,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    this.setupInterceptors();
  }

  private setupInterceptors(): void {
    // Response interceptor to handle auth errors
    this.axiosInstance.interceptors.response.use(
      (response) => response,
      (error: unknown) => {
        if (isAxiosError(error) && error.response?.status === 401) {
          this.triggerUnauthorized();
        }
        throw error;
      },
    );
  }

  private triggerUnauthorized(): void {
    for (const handler of this.unauthorizedHandlers) {
      handler();
    }
  }

  registerUnauthorizedHandler(handler: () => void): () => void {
    this.unauthorizedHandlers.push(handler);
    return () => {
      this.unauthorizedHandlers = this.unauthorizedHandlers.filter(
        (h) => h !== handler,
      );
    };
  }

  async get<T>(url: string, options: HttpRequestOptions = {}): Promise<T> {
    const response: AxiosResponse<T> = await this.axiosInstance.get(
      url,
      options,
    );
    return response.data;
  }

  async post<T>(
    url: string,
    data?: unknown,
    options: HttpRequestOptions = {},
  ): Promise<T> {
    const response: AxiosResponse<T> = await this.axiosInstance.post(
      url,
      data,
      options,
    );
    return response.data;
  }

  async put<T>(
    url: string,
    data?: unknown,
    options: HttpRequestOptions = {},
  ): Promise<T> {
    const response: AxiosResponse<T> = await this.axiosInstance.put(
      url,
      data,
      options,
    );
    return response.data;
  }

  async delete<T>(url: string, options: HttpRequestOptions = {}): Promise<T> {
    const response: AxiosResponse<T> = await this.axiosInstance.delete(
      url,
      options,
    );
    return response.data;
  }
}

export const httpClient = new HttpClient(RoutePath.BACKEND_PROXY);
export const publicHttpClient = new HttpClient(envConfig.apiBaseUrl);
