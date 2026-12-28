# Agent parity: machdoch-cloud

| Layer                                    | Count |
| ---------------------------------------- | ----- |
| Task tools                               | 3     |
| Operations listed as tools               | 24    |
| Operations reachable through the catalog | 244   |
| View operations                          | 0     |
| Excluded operations                      | 77    |
| Operations in total                      | 345   |

## Task tools

- `show_issue`
- `show_run`
- `show_board`

## Excluded

| Operation                          | Reason                                                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `get_ai_providers`                 | AI providers, their keys and CLI sign-ins are managed in settings.                                            |
| `create_ai_provider`               | AI providers, their keys and CLI sign-ins are managed in settings.                                            |
| `update_ai_provider`               | AI providers, their keys and CLI sign-ins are managed in settings.                                            |
| `get_ai_provider_login`            | AI providers, their keys and CLI sign-ins are managed in settings.                                            |
| `start_ai_provider_login`          | AI providers, their keys and CLI sign-ins are managed in settings.                                            |
| `submit_ai_provider_login_code`    | AI providers, their keys and CLI sign-ins are managed in settings.                                            |
| `cancel_ai_provider_login`         | AI providers, their keys and CLI sign-ins are managed in settings.                                            |
| `get_push_public_key`              | Browser push subscriptions are created by the web app's service worker.                                       |
| `add_push_device`                  | Browser push subscriptions are created by the web app's service worker.                                       |
| `rotate_request_channel_secret`    | Returns a credential that is shown once in settings.                                                          |
| `update_email_settings`            | SMTP credentials are entered in settings.                                                                     |
| `check_email_connection`           | SMTP credentials are entered in settings.                                                                     |
| `update_mimorii_settings`          | Mimorii tokens are entered in settings.                                                                       |
| `create_schedule`                  | Schedules act with their owner's authority, so they are created, edited and resumed in the browser.           |
| `update_schedule`                  | Schedules act with their owner's authority, so they are created, edited and resumed in the browser.           |
| `resume_schedule`                  | Schedules act with their owner's authority, so they are created, edited and resumed in the browser.           |
| `create_automation`                | Automations act with their owner's authority, so they are created, edited and enabled in the browser.         |
| `update_automation`                | Automations act with their owner's authority, so they are created, edited and enabled in the browser.         |
| `enable_automation`                | Automations act with their owner's authority, so they are created, edited and enabled in the browser.         |
| `rotate_automation_webhook`        | Returns a signing secret that is shown once in the browser.                                                   |
| `install_loop_template`            | Automations act with their owner's authority, so their definition changes in the browser.                     |
| `update_loop_config`               | Automations act with their owner's authority, so their definition changes in the browser.                     |
| `start_loop_trial`                 | Automations act with their owner's authority, so their definition changes in the browser.                     |
| `decide_loop_trial`                | Automations act with their owner's authority, so their definition changes in the browser.                     |
| `revive_loop`                      | Automations act with their owner's authority, so their definition changes in the browser.                     |
| `update_loop_settings`             | Organization settings change in the browser.                                                                  |
| `update_loop_source`               | Organization settings change in the browser.                                                                  |
| `rotate_loop_source_secret`        | Returns a secret address that is shown once in the browser.                                                   |
| `update_social_app`                | App credentials are entered in the browser and never pass through an agent.                                   |
| `preview_release_visual`           | Returns image bytes for the editor preview.                                                                   |
| `create_release_pipeline`          | Returns the deployment webhook token, which is shown once in the browser.                                     |
| `update_release_pipeline`          | Returns the deployment webhook token, which is shown once in the browser.                                     |
| `rotate_release_pipeline_webhook`  | Returns the deployment webhook token, which is shown once in the browser.                                     |
| `get_git_settings`                 | The response contains webhook secrets.                                                                        |
| `create_git_connection`            | Git connections and accounts hold access tokens, so they change in the browser.                               |
| `delete_git_connection`            | Git connections and accounts hold access tokens, so they change in the browser.                               |
| `update_git_connection`            | Git connections and accounts hold access tokens, so they change in the browser.                               |
| `start_github_app_setup`           | The setup continues on GitHub in the browser.                                                                 |
| `connect_git_account`              | Git connections and accounts hold access tokens, so they change in the browser.                               |
| `disconnect_git_account`           | Git connections and accounts hold access tokens, so they change in the browser.                               |
| `authorize_git_account`            | The sign-in continues on the provider in the browser.                                                         |
| `list_chats`                       | Conversations with the in-app agent are for people in the app; connected agents call the tools directly.      |
| `start_chat`                       | Conversations with the in-app agent are for people in the app; connected agents call the tools directly.      |
| `get_chat`                         | Conversations with the in-app agent are for people in the app; connected agents call the tools directly.      |
| `update_chat`                      | Conversations with the in-app agent are for people in the app; connected agents call the tools directly.      |
| `send_chat_message`                | Conversations with the in-app agent are for people in the app; connected agents call the tools directly.      |
| `get_agent_sessions`               | Conversations with the in-app agent are for people in the app; connected agents call the tools directly.      |
| `get_handoff_options`              | Conversations with the in-app agent are for people in the app; connected agents call the tools directly.      |
| `start_agent_handoff`              | Conversations with the in-app agent are for people in the app; connected agents call the tools directly.      |
| `decide_agent_action`              | Conversations with the in-app agent are for people in the app; connected agents call the tools directly.      |
| `retry_chat_turn`                  | Conversations with the in-app agent are for people in the app; connected agents call the tools directly.      |
| `cancel_chat_turn`                 | Conversations with the in-app agent are for people in the app; connected agents call the tools directly.      |
| `create_execution_profile`         | Execution profiles are set up in settings.                                                                    |
| `update_execution_profile`         | Execution profiles are set up in settings.                                                                    |
| `register_execution_worker`        | The response contains a runner token.                                                                         |
| `rotate_execution_worker`          | The response contains a runner token.                                                                         |
| `list_integrations`                | Only the person connects integrations and decides what they may do                                            |
| `list_integration_connections`     | Only the person connects integrations and decides what they may do                                            |
| `create_integration_connection`    | Only the person connects integrations and decides what they may do                                            |
| `delete_integration_connection`    | Only the person connects integrations and decides what they may do                                            |
| `update_integration_connection`    | Only the person connects integrations and decides what they may do                                            |
| `authorize_integration_connection` | Only the person connects integrations and decides what they may do                                            |
| `accept_integration_tool_changes`  | Only the person connects integrations and decides what they may do                                            |
| `get_integration_view`             | Only the person connects integrations and decides what they may do                                            |
| `call_integration_view_tool`       | Only the person connects integrations and decides what they may do                                            |
| `enable_recipe`                    | Recipes create automations and webhook subscriptions with your authority, so they are enabled in the browser. |
| `disable_recipe`                   | Recipes create automations and webhook subscriptions with your authority, so they are enabled in the browser. |
| `get_billing_plan`                 | People manage plans and purchases in settings.                                                                |
| `create_checkout`                  | People manage plans and purchases in settings.                                                                |
| `get_checkout`                     | People manage plans and purchases in settings.                                                                |
| `restore_purchases`                | People manage plans and purchases in settings.                                                                |
| `list_connected_apps`              | Only the person manages which apps can act for them                                                           |
| `list_connected_app_tool_calls`    | Only the person manages which apps can act for them                                                           |
| `revoke_connected_app`             | Only the person manages which apps can act for them                                                           |
| `create_access_token`              | Only the person manages which apps can act for them                                                           |
| `get_authorization_request`        | Only the person manages which apps can act for them                                                           |
| `decide_authorization_request`     | Only the person manages which apps can act for them                                                           |
