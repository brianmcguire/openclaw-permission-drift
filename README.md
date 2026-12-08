# Permission Drift for OpenClaw

Permission Drift helps Gateway administrators see what changed since they last reviewed access. Comparing the same fields before and after an upgrade makes it easier to spot an unexpected tool grant, an approval policy change, or a newly enabled plugin.

## Install

Use OpenClaw 2026.12.1 or later and Node 24.16+ below 25 or Node 26.1+. Install on the machine running the Gateway. The dashboard and baseline actions require `operator.admin`.

On the Gateway host, install from ClawHub:

```sh
openclaw plugins install clawhub:@brianmcguire/openclaw-permission-drift --accept-capabilities
```

Open the Control UI served by that Gateway over HTTPS or localhost, then choose **Pages → Permission Drift**. On the OpenClaw desktop app, open the dashboard for the Gateway where you installed the plugin. If the page is missing, confirm the plugin is enabled in **Settings → Plugins** and check whether the Gateway has opted out of third-party plugin UI with `gateway.controlUi.experimental.customPlugins: false`. [OpenClaw plugin UI requirements](https://docs.openclaw.ai/plugins/feature-plugins#enable-custom-plugin-ui)

### Build from source

```sh
npm ci
npm run build
npm test
npm pack
openclaw plugins install ./brianmcguire-openclaw-permission-drift-0.1.1.tgz --force --accept-capabilities
```

The local install command accepts the capabilities of the archive. Review the source before installing.

## First check

1. In **Permission Drift**, open **Current settings** to see the fields this plugin tracks. Use **Area** to narrow the view.
2. Compare those settings with your intended policy. Choose **Save baseline**, then **Confirm baseline** when they match.
3. After a change or upgrade, choose **Check now**. The **Changes** view shows each added, removed, or changed setting with its old and new value. The page also shows the last check time and baseline time.
4. Investigate unexpected changes in OpenClaw. When you are satisfied with the new settings, choose **Replace baseline** and confirm. Replacement discards the previous baseline. If another administrator changes the baseline or tracked settings during your review, refresh and inspect the new values before saving.

## Use cases

| Situation | Example finding | What to do |
| --- | --- | --- |
| Review a tool-policy edit | The reporting agent's `alsoAllow` list gains `exec`. | Confirm who requested shell tool access and inspect the execution policy that would apply. |
| Check channel access after onboarding | A channel's DM policy changes from pairing to allowlist, or its allowlist still has two entries but membership changed. | Verify the expected account or peer in OpenClaw's channel settings. The plugin shows counts and whether membership changed. |
| Check an upgrade | An installed plugin's version changes or a bundled plugin appears. | Review the release notes and whether the plugin should be enabled. Bundled inventories can change during OpenClaw upgrades. |
| Review an approval setting | A Gateway or agent's configured approval prompt changes from always to on-miss. | Confirm that the selected mode matches policy, then check any host-owned approvals separately. |

### Example review after an upgrade

You saved a baseline with the reporting agent's `alsoAllow` set to `read`. After an upgrade, **Check now → Changes** shows `read, exec` in the current column. Check the agent's tool and execution policies to see whether the new grant was intentional. Keep the existing baseline while you investigate. Once the settings match your intent, confirm a replacement baseline or run another check after reverting the edit.

## What it tracks

| Area | Fields tracked |
| --- | --- |
| Agents and tools | Configured agent IDs, global and per-agent tool profiles, and `allow`, `alsoAllow`, and `deny` lists |
| Execution | Global and per-agent `tools.exec` host, security, approval prompt, and strict inline evaluation settings, plus agent and default sandbox modes |
| Channels | Enabled status, DM and group policy, and changes in `allowFrom` and `groupAllowFrom` at the channel and account levels when those fields are present |
| Plugins | Global loading enable/allow/deny settings and installed IDs, enabled status, versions, and source types from the Gateway inventory |

The comparison uses the Gateway's current validated configuration and installed-plugin inventory. A configured grant may still be restricted by the session, provider, tool implementation, sandbox, or node host. `Not set` means the tracked field was absent from the report, so consult the applicable OpenClaw default or inherited policy before interpreting it. The page reports differences, leaving risk assessment to the operator.

## Benefits and trade-offs

| Benefits | Trade-offs |
| --- | --- |
| Gives upgrade reviews a known starting point and a precise list of config differences. | A baseline can preserve an unsafe setting if it is saved without review. Bundled-plugin updates can produce many benign changes. |
| Makes same-size channel allowlist changes visible without displaying member IDs. | You still need OpenClaw's channel settings to identify the members that changed. |
| Keeping one baseline on the Gateway makes checks quick and reproducible. | This is an on-demand comparison. A change that was reverted between checks may be invisible. Baseline replacement overwrites the old comparison point. |
| Uses OpenClaw's existing configuration and inventory APIs and needs no model provider. | Coverage is limited to the listed fields. Effective per-session permissions, host-owned exec approvals, secrets, plugin internals, and changelog history need their own checks. |

## Data and permissions

The Gateway plugin reads through the authenticated `config.get` and `plugins.list` APIs. Both plugin endpoints require an administrator, including the report endpoint. Baseline confirmation writes only the plugin's baseline file in the Gateway state directory.

The stored baseline contains selected policy values and inventory metadata. Channel member IDs are reduced to counts and fingerprints, and account labels are pseudonymous. Keep the baseline private along with the rest of the Gateway state. The browser gets display values, not member fingerprints or the raw configuration. Permission Drift sends nothing to a model or monitoring service.

The baseline file is `permission-drift-baseline.json` in the Gateway state directory. If it cannot be read, the dashboard shows an error instead of treating it as a clean comparison. Check the file's permissions or restore a known-good backup. Keep a copy before replacing a baseline if you need to retain it.

[OpenClaw operator scopes](https://docs.openclaw.ai/gateway/operator-scopes) · [Tool policy](https://docs.openclaw.ai/gateway/config-tools/tool-policy) · [Security audit checks](https://docs.openclaw.ai/gateway/security/audit-checks)
