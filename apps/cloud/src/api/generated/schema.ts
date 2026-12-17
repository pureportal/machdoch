export interface paths {
    "/labels": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List labels
         * @description Lists a team's labels, archived ones included, ordered by name. Use set_issue_labels to put labels on an issue.
         */
        get: operations["list_labels"];
        put?: never;
        /**
         * Create a label
         * @description Creates a label for a team. Names are unique per team, ignoring case; a team has at most 200 labels.
         */
        post: operations["create_label"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/labels/{labelId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * Update a label
         * @description Renames, recolors, archives or restores a label. Archived labels stay on issues but cannot be added again.
         */
        patch: operations["update_label"];
        trace?: never;
    };
    "/issues/{issueId}/labels": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get an issue's labels
         * @description Returns the labels on one issue.
         */
        get: operations["get_issue_labels"];
        /**
         * Set an issue's labels
         * @description Replaces the labels on an issue with the given list. Send the full list: labels left out are removed. Labels must belong to the issue's team.
         */
        put: operations["set_issue_labels"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/connected-apps": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List connected apps
         * @description Lists the OAuth apps and personal access tokens that can act for the signed-in user.
         */
        get: operations["list_connected_apps"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/connected-apps/{connectionId}/tool-calls": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List tool calls of a connected app
         * @description Lists the tool calls a connected app made in the last 30 days, newest first.
         */
        get: operations["list_connected_app_tool_calls"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/connected-apps/{connectionId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Revoke a connected app
         * @description Revokes an OAuth grant or a personal access token immediately.
         */
        delete: operations["revoke_connected_app"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/access-tokens": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Create an access token
         * @description Creates a personal access token for scripts and headless agents. The token is returned once.
         */
        post: operations["create_access_token"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/authorization-requests/{requestId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get an authorization request
         * @description Reads a pending OAuth authorization request for the consent page, or where to send the user when no consent is needed.
         */
        get: operations["get_authorization_request"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/authorization-requests/{requestId}/decide": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Allow or deny an authorization request
         * @description Records the user's decision on the consent page and returns the address that sends the user back to the app.
         */
        post: operations["decide_authorization_request"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        Problem: {
            type: string;
            title: string;
            status: number;
            detail: string;
            /** @enum {string} */
            code: "invalid_input" | "unauthorized" | "forbidden" | "not_found" | "conflict" | "precondition_failed" | "rate_limited" | "unavailable" | "internal";
            requestId: string;
            errors?: {
                path: string;
                message: string;
            }[];
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    list_labels: {
        parameters: {
            query: {
                teamId: string;
                cursor?: string;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        items: {
                            id: string;
                            uri: string;
                            /** Format: uri */
                            webUrl: string;
                            title: string;
                            /** Format: date-time */
                            createdAt: string;
                            /** Format: date-time */
                            updatedAt: string;
                            teamId: string;
                            /** @enum {string} */
                            color: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink";
                            archived: boolean;
                        }[];
                        nextCursor: string | null;
                    };
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    create_label: {
        parameters: {
            query?: never;
            header?: {
                "Idempotency-Key"?: string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /** @description Team ID. Find teams with list_teams. */
                    teamId: string;
                    title: string;
                    /** @enum {string} */
                    color: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink";
                };
            };
        };
        responses: {
            /** @description OK */
            201: {
                headers: {
                    Location?: string;
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        id: string;
                        uri: string;
                        /** Format: uri */
                        webUrl: string;
                        title: string;
                        /** Format: date-time */
                        createdAt: string;
                        /** Format: date-time */
                        updatedAt: string;
                        teamId: string;
                        /** @enum {string} */
                        color: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink";
                        archived: boolean;
                    };
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    update_label: {
        parameters: {
            query?: never;
            header?: {
                "If-Match"?: string;
            };
            path: {
                labelId: string;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": {
                    title?: string;
                    /** @enum {string} */
                    color?: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink";
                    archived?: boolean;
                };
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        id: string;
                        uri: string;
                        /** Format: uri */
                        webUrl: string;
                        title: string;
                        /** Format: date-time */
                        createdAt: string;
                        /** Format: date-time */
                        updatedAt: string;
                        teamId: string;
                        /** @enum {string} */
                        color: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink";
                        archived: boolean;
                    };
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_issue_labels: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                issueId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        issueId: string;
                        labels: {
                            id: string;
                            uri: string;
                            /** Format: uri */
                            webUrl: string;
                            title: string;
                            /** Format: date-time */
                            createdAt: string;
                            /** Format: date-time */
                            updatedAt: string;
                            teamId: string;
                            /** @enum {string} */
                            color: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink";
                            archived: boolean;
                        }[];
                    };
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    set_issue_labels: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                issueId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    labelIds: string[];
                };
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        issueId: string;
                        labels: {
                            id: string;
                            uri: string;
                            /** Format: uri */
                            webUrl: string;
                            title: string;
                            /** Format: date-time */
                            createdAt: string;
                            /** Format: date-time */
                            updatedAt: string;
                            teamId: string;
                            /** @enum {string} */
                            color: "gray" | "blue" | "green" | "yellow" | "orange" | "red" | "purple" | "pink";
                            archived: boolean;
                        }[];
                    };
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    list_connected_apps: {
        parameters: {
            query?: {
                cursor?: string;
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        items: {
                            id: string;
                            /** @enum {string} */
                            kind: "oauth" | "personal_access_token";
                            name: string;
                            trust: ({
                                /** @constant */
                                kind: "verified";
                                domain: string;
                            } | {
                                /** @constant */
                                kind: "desktop";
                            } | {
                                /** @constant */
                                kind: "unverified";
                                redirectHost: string;
                            }) | null;
                            scopes: ("mcp:read" | "mcp:write" | "mcp:execute")[];
                            tenantId: string | null;
                            /** Format: date-time */
                            createdAt: string;
                            lastUsedAt: string | null;
                            expiresAt: string | null;
                            toolCalls: number;
                        }[];
                        nextCursor: string | null;
                    };
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    list_connected_app_tool_calls: {
        parameters: {
            query?: {
                cursor?: string;
                limit?: number;
            };
            header?: never;
            path: {
                connectionId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        items: {
                            requestId: string;
                            tool: string;
                            operation: string | null;
                            /** Format: date-time */
                            at: string;
                            write: boolean;
                            outcome: string;
                        }[];
                        nextCursor: string | null;
                    };
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    revoke_connected_app: {
        parameters: {
            query?: never;
            header?: {
                "If-Match"?: string;
            };
            path: {
                connectionId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": unknown | unknown;
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    create_access_token: {
        parameters: {
            query?: never;
            header?: {
                "Idempotency-Key"?: string;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    name: string;
                    scopes: ("mcp:read" | "mcp:write" | "mcp:execute")[];
                    /** Format: date-time */
                    expiresAt: string;
                };
            };
        };
        responses: {
            /** @description OK */
            201: {
                headers: {
                    Location?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        id: string;
                        name: string;
                        scopes: ("mcp:read" | "mcp:write" | "mcp:execute")[];
                        /** Format: date-time */
                        expiresAt: string;
                        token: string;
                    };
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_authorization_request: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                requestId: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** @constant */
                        status: "ready";
                        clientName: string;
                        logoUri: string | null;
                        trust: {
                            /** @constant */
                            kind: "verified";
                            domain: string;
                        } | {
                            /** @constant */
                            kind: "desktop";
                        } | {
                            /** @constant */
                            kind: "unverified";
                            redirectHost: string;
                        };
                        scopes: ("mcp:read" | "mcp:write" | "mcp:execute")[];
                    } | {
                        /** @constant */
                        status: "redirect";
                        /** Format: uri */
                        location: string;
                    } | {
                        /** @constant */
                        status: "invalid";
                        message: string;
                    };
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    decide_authorization_request: {
        parameters: {
            query?: never;
            header?: {
                "Idempotency-Key"?: string;
            };
            path: {
                requestId: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /** @enum {string} */
                    decision: "allow" | "deny";
                    /**
                     * @default [
                     *       "mcp:read"
                     *     ]
                     */
                    scopes?: ("mcp:read" | "mcp:write" | "mcp:execute")[];
                    /** @default null */
                    tenantId?: string | null;
                };
            };
        };
        responses: {
            /** @description OK */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        /** Format: uri */
                        location: string;
                    };
                };
            };
            /** @description Problem details */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
}
