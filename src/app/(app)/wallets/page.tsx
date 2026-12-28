import WalletsPageClient from './WalletsPageClient';

/**
 * Seconds the router may reuse this page without asking the server. Safe to
 * keep long: it holds no data, WalletsPageClient reads it in the browser.
 * If Next drops this unstable option, each visit asks the server again.
 */
export const unstable_dynamicStaleTime = 300;

export default function WalletsPage() {
  return <WalletsPageClient />;
}
