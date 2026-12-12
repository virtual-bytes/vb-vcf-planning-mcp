# vb-vcf-planning-mcp

VMware Cloud Foundation planning for AI agents: upgrade paths, bills of materials and core licensing, from the
VirtualBytes [upgrade path advisor](https://tools.virtualbytes.io/vcf-upgrade-advisor) and
[license core calculator](https://tools.virtualbytes.io/vcf-license-calculator). AI agents tend to guess VCF
versions, upgrade hops and licensing rules; this gives them the tools' answers, with the Broadcom source for
every hop and rule.

Runs on your machine over stdio. Needs Node.js 18 or later, nothing else: no dependencies, no account, no API key,
no network calls. All tools are read-only.

## Tools

| Tool | What it does |
| --- | --- |
| `upgrade_path` | The supported path between two VCF versions (4.0 to 9.1.2): each hop with prerequisites, core versions after it, BOM summary, component upgrade order for 9.1 targets, release notes that matter and sources. Explains downgrades, forward-only release dates and unsupported paths. |
| `vcf_versions` | Every version with release date, end of life, and ESX, vCenter, NSX, vSAN and SDDC Manager versions. |
| `vcf_bom` | The full bill of materials for a 9.x release, optionally one group (`lcm`, `ops`, `k8s`, `svc`, `tools`). |
| `license_cores` | Cores to license for VCF or VVF, cluster by cluster: 16-core minimum per CPU, included vSAN TiB (pooled), vSAN add-on to buy. Give cores per CPU or a CPU model. Notes cite KB 313548 and the VCF 9.1 licensing docs, and flag what Broadcom leaves uncertain. |
| `cpu_cores` | Cores per CPU for 551 Intel Xeon and AMD EPYC models, from Intel ARK and AMD's spec tables. |

Versions accept `5.2.1`, `5.2.1.0` or `VCF 5.2.1`.

## Install

From source:

```bash
git clone https://github.com/virtual-bytes/vb-vcf-planning-mcp.git
claude mcp add -s user vb-vcf-planning -- node /path/to/vb-vcf-planning-mcp/server.js
```

Claude Desktop (`claude_desktop_config.json`) or any client that takes an `mcpServers` block:

```json
{
  "mcpServers": {
    "vb-vcf-planning": { "command": "node", "args": ["/path/to/vb-vcf-planning-mcp/server.js"] }
  }
}
```

Ask, for example: *"We're on VCF 5.2.1 and want 9.1.2. What's the path and what do we need to do first?"* or
*"License 3 clusters of 6 hosts with 2 × Xeon Gold 6430 and 400 TiB raw vSAN each, VCF."*

`VB_PLAN_LOG=/path/to/file` appends one JSON line per tool call.

## Where the answers come from

`model.generated.js` is generated from the web tools' own code and data, so the server answers exactly as
the tools on tools.virtualbytes.io do. New VCF releases arrive as new versions of this package.

## Test

```bash
node test.js        # -v prints sample answers
```

Runs the web tools' own check cases (`test/cases.json`: 17 licence calculations, 20 CPU lookups, 23 upgrade paths),
then drives the server over stdio: multi-hop and 9.1.2 plans, forward-only and downgrade refusals, the bill of
materials, the KB 313548 cases through `license_cores`, CPU-model lookup and the uncertain VVF rounding.

## About

Planning answers come from public Broadcom documentation, release notes and KBs. Check them against the Broadcom
Product Interoperability Matrix and your Broadcom partner before upgrading production or placing an order.
VirtualBytes is independent and not affiliated with Broadcom or VMware.

Questions, bugs and ideas: [GitHub Issues](https://github.com/virtual-bytes/vb-vcf-planning-mcp/issues).

Free to use; all rights reserved. See [LICENSE](LICENSE).
