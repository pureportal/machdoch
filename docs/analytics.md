# Usage measurement

Machdoch measures usage with [`@pureportal/analytics`](https://github.com/pureportal/pureportal-kit/tree/main/packages/analytics), which asks for consent, stores the choice and sends to Mimorii or Swetrix. `packages/analytics` holds what is specific to Machdoch: the events and the hosted site.

| Application      | Measured by                                      | Choice                                                    |
| ---------------- | ------------------------------------------------ | --------------------------------------------------------- |
| Landing page     | PurePortal's Mimorii                             | Notice; footer → Privacy settings                         |
| machdoch.cloud   | The operator's Mimorii or Swetrix, off by default | Notice; Settings → Preferences                            |
| Desktop          | PurePortal's Mimorii                             | Notice; Settings → Privacy                                |
| Command line     | PurePortal's Mimorii                             | Off until `MACHDOCH_ANALYTICS=on` is set in the environment |

Development builds measure nothing.

## Self-hosted machdoch.cloud

| Variable             | Value                                                                               |
| -------------------- | ----------------------------------------------------------------------------------- |
| `ANALYTICS_PROVIDER` | `mimorii` or `swetrix`                                                              |
| `ANALYTICS_URL`      | The analytics server, or a path that your reverse proxy forwards, such as `/mimorii` |
| `ANALYTICS_SITE`     | The site key in Mimorii or the project ID in Swetrix                                |

The variables are read when the server starts, and the image contains no analytics address. The notice names the operator and links the privacy policy entered during setup.

## Events

| Event                                              | Properties                                        |
| -------------------------------------------------- | ------------------------------------------------- |
| `Feature used`                                     | `feature`                                         |
| `Operation completed`, `Operation failed`          | `feature`, `operation`, `duration_ms`             |
| `Job started`                                      | `feature`                                         |
| `Job completed`, `Job failed`, `Job cancelled`     | `feature`, `duration_ms`                          |
| `App started`                                      | `version`                                         |

`packages/analytics/src/catalog.ts` lists the features and operations. Views are reported as `/app/<feature>`, command-line calls as `/cli/<command>`. Pages, active time, loading times and errors come from the shared package.

Prompts, answers, file names, paths, command arguments, and IDs of jobs, devices and accounts are never sent. The application is marked `data-analytics-mask`, so clicks, links and downloads inside it are not recorded. Error messages are sent without local paths, addresses, email addresses, tokens and IDs.
