# SORA v2 Hashi transfer recovery

Open the original SORA v2 → Ethereum transfer in Bridge history. **Retry status check** reads the saved transaction and chain state. It does not request a signature. Keep the original history entry and transaction hashes while the outcome remains unknown.

## Source transaction

- If the SORA v2 RPC reply was lost after signing, the wallet retains the extrinsic hash. Recovery checks that precise extrinsic, sender, block and execution result. Existing history entries with an error and a signed hash use the same check.
- A missing or inconclusive result keeps the status check available. A confirmed failed extrinsic or a Hashi request marked `Failed` or `Broken` ends tracking for that entry. The SDK reads the status variant directly because these two variants carry dispatch error data.
- If the source succeeded, the bridge resumes looking for the registered request and peer approvals. A recovered request requires a separate user confirmation to claim on Ethereum.

## Ethereum claim

A saved transaction hash or prepared wallet submission is evidence of a possible broadcast. Recovery follows that transaction. A missing receipt, an explorer error or an inconclusive provider response cannot authorize a replacement.

After a mined revert, the bridge checks the original sender, selected chain, bridge contracts and recipient nonce. It archives the old hash in `payload.hashiRevertedClaims` only when the request remains unused and no transaction is pending. A separate confirmation starts the replacement claim. Under the cross-tab submission lock, the bridge rechecks the active row, account, chain and claim status before recording the new wallet request. The SORA v2 transfer is never repeated by this process.

An unavailable Ethereum fee estimate appears as a dash. A stored mined fee, including zero, remains visible. An unavailable estimate on the transfer form does not prevent checking a historical transfer.

If status remains unknown, contact support with the available public transaction hashes. Never share a recovery phrase, private key or wallet password.
