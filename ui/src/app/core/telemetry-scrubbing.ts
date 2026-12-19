const SECRET_LINK = /\/(invite|reset)\/[^/"'?#\s\\]+/g;
const ENCODED_SECRET_LINK = /%2F(invite|reset)%2F[^/"'?#\s\\%]+/gi;
const QUERY_STRING = /((?:https?:\/\/|\/)[^"'?\s\\]*)\?[^"'\s\\]*/g;

export function scrubUrls(text: string): string {
  return text
    .replace(QUERY_STRING, '$1')
    .replace(SECRET_LINK, '/$1/:secret')
    .replace(ENCODED_SECRET_LINK, '%2F$1%2F:secret');
}
