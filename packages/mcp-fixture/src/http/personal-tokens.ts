/**
 * Personal tokens the `/<source>/token/mcp` paths accept (personal-token, Test Strategy): one live token per
 * account, issued and revoked by `/_control/*`. The value is built from the account and a counter, so it stays
 * deterministic; it is a fixture value, not a secret.
 */
export class PersonalTokens {
  private readonly accounts = new Map<string, string>();
  private issued = 0;

  /** A new token for `account`; its earlier token stops working. */
  issue(account: string): string {
    this.revoke(account);
    this.issued += 1;
    const token = `fixture-personal-token-${account}-${this.issued}`;
    this.accounts.set(token, account);
    return token;
  }

  /** Every token of `account` stops working (401). */
  revoke(account: string): void {
    for (const [token, owner] of this.accounts) {
      if (owner === account) this.accounts.delete(token);
    }
  }

  /** The account of a live token, or `undefined`. */
  accountOf(token: string): string | undefined {
    return this.accounts.get(token);
  }
}
