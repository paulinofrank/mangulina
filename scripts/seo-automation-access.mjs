/** Credentials are bound to the immutable origin verified by the release gate. */
export function seoAutomationHeaders(origin, env) {
  const oidc = env.VERCEL_TRUSTED_OIDC_TOKEN;
  const bypass = env.SEO_AUTOMATION_BYPASS_SECRET;
  if (env.SEO_REQUIRE_AUTOMATION_BYPASS === '1' && !bypass) {
    throw new Error('The staged SEO automation bypass credential is required.');
  }
  if (!oidc && !bypass) return {};
  if (!/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin) || origin !== env.SEO_VERIFIED_ORIGIN) {
    throw new Error('SEO credentials require the exact verified immutable deployment origin.');
  }
  return {
    ...(oidc ? { 'x-vercel-trusted-oidc-idp-token': oidc } : {}),
    ...(bypass ? { 'x-vercel-protection-bypass': bypass } : {}),
  };
}
