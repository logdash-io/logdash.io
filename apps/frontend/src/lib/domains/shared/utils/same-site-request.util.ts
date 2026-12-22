const SAME_SITE_FETCH_SITES = ['same-origin', 'none'];

export const is_same_site_request = (request: Request): boolean =>
  SAME_SITE_FETCH_SITES.includes(request.headers.get('sec-fetch-site') ?? '');

export const is_same_origin_request = (request: Request): boolean => {
  if (is_read_request(request)) {
    return (
      !request.headers.has('sec-fetch-site') || is_same_site_request(request)
    );
  }

  return (
    request.headers.get('origin') === new URL(request.url).origin &&
    request.headers.get('sec-fetch-site') === 'same-origin'
  );
};

export const is_read_request = (request: Request): boolean =>
  ['GET', 'HEAD'].includes(request.method);
