// Written from /v1/openapi.json by `npm run api-types --workspace @ai-agents/panel`. Do not edit by hand.
export interface Api {
  "POST /v1/panel/login": {
    query: never;
    body: {
      business: string;
      email: string;
      password: string;
    };
    answer: void;
  };
  "POST /v1/panel/logout": {
    query: never;
    body: never;
    answer: void;
  };
  "POST /v1/panel/password": {
    query: never;
    body: {
      current: string;
      next: string;
    };
    answer: {
      ok: true;
    };
  };
  "GET /v1/panel/me": {
    query: never;
    body: never;
    answer: {
      business: string;
      businessName: string;
      actor: string;
      name: string;
      email: string;
      role: "owner" | "agent" | "viewer" | null;
      csrfToken: string | null;
      permissions: ("read" | "write" | "approve" | "admin")[];
    };
  };
  "GET /v1/panel/demo": {
    query: never;
    body: never;
    answer: {
      accounts: {
        business: string;
        businessName: string;
        email: string;
        password: string;
        role: "owner" | "agent" | "viewer";
      }[];
    };
  };
  "GET /v1/conversations": {
    query: {
      status?: "ai" | "waiting_human" | "human" | "closed";
      cursor?: string;
      limit?: number;
    };
    body: never;
    answer: void;
  };
  "GET /v1/conversations/{id}": {
    query: never;
    body: never;
    answer: void;
  };
  "POST /v1/conversations/{id}/take": {
    query: never;
    body: {
      force?: boolean;
    };
    answer: void;
  };
  "POST /v1/conversations/{id}/release": {
    query: never;
    body: never;
    answer: void;
  };
  "POST /v1/conversations/{id}/close": {
    query: never;
    body: never;
    answer: void;
  };
  "POST /v1/conversations/{id}/reply": {
    query: never;
    body: {
      text: string;
    };
    answer: void;
  };
  "POST /v1/conversations/{id}/approvals/{approvalId}": {
    query: never;
    body: {
      approved: boolean;
    };
    answer: void;
  };
  "GET /v1/panel/api-keys": {
    query: never;
    body: never;
    answer: {
      keys: {
        id: string;
        name: string;
        scopes: ("read" | "write" | "approve")[];
        createdAt: string;
        revokedAt: string | null;
      }[];
    };
  };
  "POST /v1/panel/api-keys": {
    query: never;
    body: {
      name: string;
      scopes: ("read" | "write" | "approve")[];
    };
    answer: {
      id: string;
      key: string;
    };
  };
  "DELETE /v1/panel/api-keys/{id}": {
    query: never;
    body: never;
    answer: void;
  };
  "GET /v1/panel/overview": {
    query: {
      days?: number;
    };
    body: never;
    answer: {
      since: string;
      totals: {
        conversations: number;
        resolvedByAi: number;
        passedToPeople: number;
        stillOpen: number;
        unansweredQuestions: number;
        costUsd: number;
      };
      days: {
        day: string;
        resolvedByAi: number;
        passedToPeople: number;
        stillOpen: number;
        costUsd: number;
      }[];
      waiting: {
        conversations: number;
        approvals: number;
        documents: number;
      };
      budget: {
        dailyBudgetUsd: number;
        alertShare: number;
        spentTodayUsd: number;
      };
    };
  };
  "GET /v1/panel/conversations": {
    query: {
      status?: "ai" | "waiting_human" | "human" | "closed";
      outcome?: "ai" | "team" | "open";
      channel?: "web" | "whatsapp" | "telegram" | "voice" | "email";
      days?: number;
      search?: string;
      cursor?: string;
      limit?: number;
    };
    body: never;
    answer: {
      items: {
        id: string;
        channel: "web" | "whatsapp" | "telegram" | "voice" | "email";
        agentId: string;
        agentVersion: number;
        customer: {
          channelUserId: string;
          name?: string;
          email?: string;
          phone?: string;
        };
        language: "en" | "es";
        status: "ai" | "waiting_human" | "human" | "closed";
        handoffReason?: "customer_asked" | "not_in_knowledge" | "sensitive_topic" | "upset_customer" | "tool_failed" | "limit_reached";
        pendingApproval?: {
          id: string;
          tool: string;
          by: "customer" | "staff";
          description: string;
          input: unknown;
          expiresAt: string;
        };
        createdAt: string;
        lastMessageAt: string;
        outcome: "ai" | "team" | "open";
        preview: string;
        takenBy?: string;
        takenByName?: string;
        unanswered: number;
      }[];
      nextCursor?: string;
    };
  };
  "GET /v1/panel/conversations/{id}": {
    query: never;
    body: never;
    answer: {
      conversation: {
        id: string;
        channel: "web" | "whatsapp" | "telegram" | "voice" | "email";
        agentId: string;
        agentVersion: number;
        customer: {
          channelUserId: string;
          name?: string;
          email?: string;
          phone?: string;
        };
        language: "en" | "es";
        status: "ai" | "waiting_human" | "human" | "closed";
        handoffReason?: "customer_asked" | "not_in_knowledge" | "sensitive_topic" | "upset_customer" | "tool_failed" | "limit_reached";
        pendingApproval?: {
          id: string;
          tool: string;
          by: "customer" | "staff";
          description: string;
          input: unknown;
          expiresAt: string;
        };
        createdAt: string;
        lastMessageAt: string;
      };
      takenBy: string | null;
      takenByName: string | null;
      messages: {
        id: string;
        author: "customer" | "agent" | "staff" | "system";
        text: string;
        citations: {
          number: number;
          documentId: string;
          title: string;
          locator: string;
          quote: string;
        }[];
        createdAt: string;
      }[];
      unsent: {
        messageId: string;
        part: number;
        status: string;
        reason: string | null;
      }[];
      summary: {
        asked: string | null;
        actions: {
          tool: string;
          ok: boolean;
          at: string;
        }[];
        unanswered: string[];
      };
      documents: {
        id: string;
        fileName: string;
        type: string;
        status: string;
      }[];
    };
  };
  "GET /v1/panel/approvals": {
    query: never;
    body: never;
    answer: {
      items: {
        conversationId: string;
        channel: "web" | "whatsapp" | "telegram" | "voice" | "email";
        customer: {
          channelUserId: string;
          name?: string;
          email?: string;
          phone?: string;
        };
        approval: {
          id: string;
          tool: string;
          by: "customer" | "staff";
          description: string;
          input: unknown;
          expiresAt: string;
        };
      }[];
    };
  };
  "GET /v1/panel/knowledge": {
    query: never;
    body: never;
    answer: {
      items: {
        id: string;
        collection: string;
        title: string;
        type: "pdf" | "docx" | "markdown" | "html" | "text" | "csv" | "faq";
        version: number;
        liveVersion?: number;
        status: "queued" | "processing" | "ready" | "failed";
        error?: string;
        warnings?: string[];
        updatedAt: string;
        validUntil?: string;
        expired: boolean;
      }[];
      collections: string[];
    };
  };
  "POST /v1/panel/knowledge": {
    query: never;
    body: {
      title: string;
      collection: string;
      type: "pdf" | "docx" | "markdown" | "html" | "text" | "csv" | "faq";
      content: string;
      validUntil?: string;
    };
    answer: {
      id: string;
      title: string;
      status: "queued" | "processing" | "ready" | "failed";
      version: number;
    };
  };
  "DELETE /v1/panel/knowledge/{id}": {
    query: never;
    body: never;
    answer: void;
  };
  "POST /v1/panel/knowledge/search": {
    query: never;
    body: {
      query: string;
      collections?: string[];
    };
    answer: {
      answerable: boolean;
      hits: {
        title: string;
        locator: string;
        quote: string;
        score: number;
        documentId: string;
        outdated: boolean;
      }[];
    };
  };
  "GET /v1/panel/unanswered": {
    query: {
      days?: number;
    };
    body: never;
    answer: {
      items: {
        topic: string;
        question: string;
        times: number;
        lastAskedAt: string;
        conversationIds: string[];
      }[];
    };
  };
  "POST /v1/panel/unanswered/answer": {
    query: never;
    body: {
      topic: string;
      question: string;
      answer: string;
      collection: string;
    };
    answer: {
      id: string;
      title: string;
      status: "queued" | "processing" | "ready" | "failed";
      version: number;
    };
  };
  "POST /v1/panel/unanswered/dismiss": {
    query: never;
    body: {
      topic: string;
    };
    answer: {
      ok: true;
    };
  };
  "GET /v1/panel/calls": {
    query: {
      cursor?: string;
      limit?: number;
    };
    body: never;
    answer: {
      items: {
        callId: string;
        conversationId: string;
        from: string;
        startedAt: string;
        durationSeconds?: number;
        result?: string;
        summary?: string;
      }[];
      nextCursor?: string;
    };
  };
  "GET /v1/panel/calls/{id}": {
    query: never;
    body: never;
    answer: {
      callId: string;
      conversationId: string;
      from: string;
      to: string;
      language: "en" | "es";
      startedAt: string;
      durationSeconds: number | null;
      endedBy: string | null;
      report: {
        result: string;
        reason: string;
        summary: string;
        done: string[];
        nextSteps: string[];
        warnings: string[];
      } | null;
      timeline: ({
        kind: "said";
        atSeconds: number;
        speaker: "caller" | "agent";
        text: string;
      } | {
        kind: "action";
        atSeconds: number;
        tool: string;
        input: unknown;
        outcome: "done" | "not_done" | "waiting" | "handed_off" | "running";
        detail: string;
      })[];
    };
  };
  "GET /v1/panel/costs": {
    query: {
      days?: number;
    };
    body: never;
    answer: {
      since: string;
      totalUsd: number;
      lines: {
        day: string;
        agentId?: string;
        source: "web" | "whatsapp" | "telegram" | "voice" | "email" | "documents" | "knowledge" | "other";
        costUsd: number;
      }[];
      budget: {
        dailyBudgetUsd: number;
        alertShare: number;
        spentTodayUsd: number;
      };
    };
  };
  "GET /v1/panel/agents": {
    query: never;
    body: never;
    answer: {
      items: {
        version: number;
        createdAt: string;
        blueprint: {
          id: string;
          version: number;
          name: string;
          purpose: string;
          instructions: string;
          tone: string;
          languages: ("en" | "es")[];
          tools: string[];
          collections: string[];
          limits: {
            maxSteps: number;
            maxToolCalls: number;
            maxCostUsd: number;
            timeoutMs: number;
          };
          handoff: {
            maxUnanswered: number;
            sensitiveTopics: string[];
            message: {
              en: string;
              es: string;
            };
          };
          greeting: {
            en: string;
            es: string;
          };
        };
      }[];
      tools: {
        name: string;
        description: string;
        effect: "read" | "write" | "external";
        approval: "none" | "customer" | "staff";
      }[];
      collections: string[];
    };
  };
  "GET /v1/panel/agents/{id}/versions": {
    query: never;
    body: never;
    answer: {
      items: {
        version: number;
        createdAt: string;
        blueprint: {
          id: string;
          version: number;
          name: string;
          purpose: string;
          instructions: string;
          tone: string;
          languages: ("en" | "es")[];
          tools: string[];
          collections: string[];
          limits: {
            maxSteps: number;
            maxToolCalls: number;
            maxCostUsd: number;
            timeoutMs: number;
          };
          handoff: {
            maxUnanswered: number;
            sensitiveTopics: string[];
            message: {
              en: string;
              es: string;
            };
          };
          greeting: {
            en: string;
            es: string;
          };
        };
      }[];
      canEvaluate: boolean;
    };
  };
  "POST /v1/panel/agents/{id}/publish": {
    query: never;
    body: {
      draft: {
        name: string;
        purpose: string;
        instructions: string;
        tone: string;
        languages: ("en" | "es")[];
        tools: string[];
        collections: string[];
        limits: {
          maxSteps: number;
          maxToolCalls: number;
          maxCostUsd: number;
          timeoutMs: number;
        };
        handoff: {
          maxUnanswered: number;
          sensitiveTopics: string[];
          message: {
            en: string;
            es: string;
          };
        };
        greeting: {
          en: string;
          es: string;
        };
      };
      expectedVersion: number;
    };
    answer: {
      version: number;
    };
  };
  "POST /v1/panel/agents/{id}/rollback": {
    query: never;
    body: {
      version: number;
      expectedVersion: number;
    };
    answer: {
      version: number;
    };
  };
  "POST /v1/panel/agents/{id}/try": {
    query: never;
    body: {
      draft: {
        name: string;
        purpose: string;
        instructions: string;
        tone: string;
        languages: ("en" | "es")[];
        tools: string[];
        collections: string[];
        limits: {
          maxSteps: number;
          maxToolCalls: number;
          maxCostUsd: number;
          timeoutMs: number;
        };
        handoff: {
          maxUnanswered: number;
          sensitiveTopics: string[];
          message: {
            en: string;
            es: string;
          };
        };
        greeting: {
          en: string;
          es: string;
        };
      };
      language: "en" | "es";
      messages: {
        role: "customer" | "agent";
        text: string;
      }[];
    };
    answer: {
      text: string;
      citations: {
        number: number;
        documentId: string;
        title: string;
        locator: string;
        quote: string;
      }[];
      tools: {
        name: string;
        ok: boolean;
        simulated: boolean;
      }[];
      handoff: "customer_asked" | "not_in_knowledge" | "sensitive_topic" | "upset_customer" | "tool_failed" | "limit_reached" | null;
      approval: string | null;
      costUsd: number;
    };
  };
  "POST /v1/panel/agents/{id}/evaluate": {
    query: never;
    body: {
      draft: {
        name: string;
        purpose: string;
        instructions: string;
        tone: string;
        languages: ("en" | "es")[];
        tools: string[];
        collections: string[];
        limits: {
          maxSteps: number;
          maxToolCalls: number;
          maxCostUsd: number;
          timeoutMs: number;
        };
        handoff: {
          maxUnanswered: number;
          sensitiveTopics: string[];
          message: {
            en: string;
            es: string;
          };
        };
        greeting: {
          en: string;
          es: string;
        };
      };
    };
    answer: {
      cases: number;
      before: {
        passed: number;
        failed: {
          id: string;
          passed: boolean;
          problems: string[];
        }[];
      };
      after: {
        passed: number;
        failed: {
          id: string;
          passed: boolean;
          problems: string[];
        }[];
      };
      worse: {
        id: string;
        passed: boolean;
        problems: string[];
      }[];
      better: string[];
      notRun: number;
      model: string;
    };
  };
  "GET /v1/panel/settings": {
    query: never;
    body: never;
    answer: {
      business: {
        name: string;
        retentionDays: number | null;
        dailyBudgetUsd: number;
        alertShare: number;
      };
      team: {
        id: string;
        name: string;
        email: string;
        role: "owner" | "agent" | "viewer";
        isMe: boolean;
      }[];
      keys: {
        id: string;
        name: string;
        scopes: string[];
        createdAt: string;
        revokedAt: string | null;
      }[];
      widgets: {
        id: string;
        key: string;
        agentId: string;
        allowedOrigins: string[];
      }[];
      channels: {
        id: string;
        channel: "whatsapp" | "telegram";
        agentId: string;
        path: string;
      }[];
      agents: {
        id: string;
        name: string;
      }[];
    };
  };
  "POST /v1/panel/settings": {
    query: never;
    body: {
      name: string;
      retentionDays: number | null;
    };
    answer: {
      ok: true;
    };
  };
  "POST /v1/panel/budget": {
    query: never;
    body: {
      dailyBudgetUsd: number;
      alertShare: number;
    };
    answer: {
      ok: true;
    };
  };
  "POST /v1/panel/team": {
    query: never;
    body: {
      name: string;
      email: string;
      role: "owner" | "agent" | "viewer";
    };
    answer: {
      id: string;
      password: string;
    };
  };
  "POST /v1/panel/team/{id}/role": {
    query: never;
    body: {
      role: "owner" | "agent" | "viewer";
    };
    answer: {
      ok: true;
    };
  };
  "POST /v1/panel/team/{id}/password": {
    query: never;
    body: never;
    answer: {
      password: string;
    };
  };
  "DELETE /v1/panel/team/{id}": {
    query: never;
    body: never;
    answer: void;
  };
  "POST /v1/panel/widgets": {
    query: never;
    body: {
      agentId: string;
      allowedOrigins: string[];
    };
    answer: {
      id: string;
    };
  };
  "DELETE /v1/panel/widgets/{id}": {
    query: never;
    body: never;
    answer: void;
  };
  "POST /v1/panel/channels": {
    query: never;
    body: {
      connection: Record<string, unknown>;
    };
    answer: {
      id: string;
      path: string;
    };
  };
  "DELETE /v1/panel/channels/{id}": {
    query: never;
    body: never;
    answer: void;
  };
  "GET /v1/panel/connections": {
    query: never;
    body: never;
    answer: {
      connections: {
        provider: string;
        status: "active" | "expired" | "disconnected";
        problem?: string;
        since?: string;
      }[];
    };
  };
  "POST /v1/panel/connections/start": {
    query: never;
    body: {
      provider: string;
    };
    answer: {
      url: string;
    };
  };
  "POST /v1/panel/connections/finish": {
    query: never;
    body: {
      state: string;
      code: string;
      account?: string;
    };
    answer: {
      provider: string;
    };
  };
  "DELETE /v1/panel/connections/{provider}": {
    query: never;
    body: never;
    answer: void;
  };
  "POST /v1/documents": {
    query: never;
    body: {
      files: {
        name: string;
        content: string;
      }[];
      conversationId?: string;
    };
    answer: {
      created: boolean;
      document: {
        id: string;
        conversationId?: string;
        fileName: string;
        type: string;
        status: "received" | "processing" | "needs_review" | "duplicate" | "approved" | "exported" | "rejected" | "failed";
        fields: Record<string, {
          value: unknown;
          confidence: "high" | "review";
          evidence?: {
            page: number;
            quote: string;
          };
          issue?: string;
        }>;
        failedRules: {
          id: string;
          message: string;
        }[];
        corrections: {
          field: string;
          from: unknown;
          to: unknown;
          by: string;
          at: string;
        }[];
        createdAt: string;
        pages?: {
          from: number;
          to: number;
        };
        warnings?: string[];
        duplicateKey?: string;
        duplicateOf?: string;
        derived?: Record<string, string>;
        revision?: number;
        decision?: {
          action: "approved" | "rejected";
          by: string;
          at: string;
          note?: string;
        };
        exports?: Record<string, string>;
      };
    };
  };
  "GET /v1/documents": {
    query: {
      status?: "received" | "processing" | "needs_review" | "duplicate" | "approved" | "exported" | "rejected" | "failed";
      type?: string;
      cursor?: string;
      limit?: number;
    };
    body: never;
    answer: {
      items: {
        id: string;
        conversationId?: string;
        fileName: string;
        type: string;
        status: "received" | "processing" | "needs_review" | "duplicate" | "approved" | "exported" | "rejected" | "failed";
        fields: Record<string, {
          value: unknown;
          confidence: "high" | "review";
          evidence?: {
            page: number;
            quote: string;
          };
          issue?: string;
        }>;
        failedRules: {
          id: string;
          message: string;
        }[];
        corrections: {
          field: string;
          from: unknown;
          to: unknown;
          by: string;
          at: string;
        }[];
        createdAt: string;
        pages?: {
          from: number;
          to: number;
        };
        warnings?: string[];
        duplicateKey?: string;
        duplicateOf?: string;
        derived?: Record<string, string>;
        revision?: number;
        decision?: {
          action: "approved" | "rejected";
          by: string;
          at: string;
          note?: string;
        };
        exports?: Record<string, string>;
      }[];
      nextCursor?: string;
    };
  };
  "GET /v1/documents/accuracy": {
    query: never;
    body: never;
    answer: void;
  };
  "GET /v1/documents/export": {
    query: {
      format?: "csv" | "json";
      type?: string;
    };
    body: never;
    answer: void;
  };
  "GET /v1/documents/types": {
    query: never;
    body: never;
    answer: {
      items: {
        type: string;
        description: string;
        fields: {
          name: string;
          kind: string;
          columns?: {
            name: string;
            kind: string;
          }[];
        }[];
      }[];
    };
  };
  "GET /v1/documents/{id}/file": {
    query: {
      part?: number;
    };
    body: never;
    answer: void;
  };
  "GET /v1/documents/{id}": {
    query: never;
    body: never;
    answer: {
      id: string;
      conversationId?: string;
      fileName: string;
      type: string;
      status: "received" | "processing" | "needs_review" | "duplicate" | "approved" | "exported" | "rejected" | "failed";
      fields: Record<string, {
        value: unknown;
        confidence: "high" | "review";
        evidence?: {
          page: number;
          quote: string;
        };
        issue?: string;
      }>;
      failedRules: {
        id: string;
        message: string;
      }[];
      corrections: {
        field: string;
        from: unknown;
        to: unknown;
        by: string;
        at: string;
      }[];
      createdAt: string;
      pages?: {
        from: number;
        to: number;
      };
      warnings?: string[];
      duplicateKey?: string;
      duplicateOf?: string;
      derived?: Record<string, string>;
      revision?: number;
      decision?: {
        action: "approved" | "rejected";
        by: string;
        at: string;
        note?: string;
      };
      exports?: Record<string, string>;
    };
  };
  "POST /v1/documents/{id}/fields": {
    query: never;
    body: {
      revision?: number;
      corrections: {
        field: string;
        value: string | number | boolean | null;
      }[];
    };
    answer: {
      id: string;
      conversationId?: string;
      fileName: string;
      type: string;
      status: "received" | "processing" | "needs_review" | "duplicate" | "approved" | "exported" | "rejected" | "failed";
      fields: Record<string, {
        value: unknown;
        confidence: "high" | "review";
        evidence?: {
          page: number;
          quote: string;
        };
        issue?: string;
      }>;
      failedRules: {
        id: string;
        message: string;
      }[];
      corrections: {
        field: string;
        from: unknown;
        to: unknown;
        by: string;
        at: string;
      }[];
      createdAt: string;
      pages?: {
        from: number;
        to: number;
      };
      warnings?: string[];
      duplicateKey?: string;
      duplicateOf?: string;
      derived?: Record<string, string>;
      revision?: number;
      decision?: {
        action: "approved" | "rejected";
        by: string;
        at: string;
        note?: string;
      };
      exports?: Record<string, string>;
    };
  };
  "POST /v1/documents/{id}/approve": {
    query: never;
    body: {
      revision: number;
      anyway?: boolean;
      note?: string;
    };
    answer: {
      id: string;
      conversationId?: string;
      fileName: string;
      type: string;
      status: "received" | "processing" | "needs_review" | "duplicate" | "approved" | "exported" | "rejected" | "failed";
      fields: Record<string, {
        value: unknown;
        confidence: "high" | "review";
        evidence?: {
          page: number;
          quote: string;
        };
        issue?: string;
      }>;
      failedRules: {
        id: string;
        message: string;
      }[];
      corrections: {
        field: string;
        from: unknown;
        to: unknown;
        by: string;
        at: string;
      }[];
      createdAt: string;
      pages?: {
        from: number;
        to: number;
      };
      warnings?: string[];
      duplicateKey?: string;
      duplicateOf?: string;
      derived?: Record<string, string>;
      revision?: number;
      decision?: {
        action: "approved" | "rejected";
        by: string;
        at: string;
        note?: string;
      };
      exports?: Record<string, string>;
    };
  };
  "POST /v1/documents/{id}/reject": {
    query: never;
    body: {
      note?: string;
    };
    answer: {
      id: string;
      conversationId?: string;
      fileName: string;
      type: string;
      status: "received" | "processing" | "needs_review" | "duplicate" | "approved" | "exported" | "rejected" | "failed";
      fields: Record<string, {
        value: unknown;
        confidence: "high" | "review";
        evidence?: {
          page: number;
          quote: string;
        };
        issue?: string;
      }>;
      failedRules: {
        id: string;
        message: string;
      }[];
      corrections: {
        field: string;
        from: unknown;
        to: unknown;
        by: string;
        at: string;
      }[];
      createdAt: string;
      pages?: {
        from: number;
        to: number;
      };
      warnings?: string[];
      duplicateKey?: string;
      duplicateOf?: string;
      derived?: Record<string, string>;
      revision?: number;
      decision?: {
        action: "approved" | "rejected";
        by: string;
        at: string;
        note?: string;
      };
      exports?: Record<string, string>;
    };
  };
  "POST /v1/documents/{id}/type": {
    query: never;
    body: {
      type: string;
    };
    answer: {
      id: string;
      conversationId?: string;
      fileName: string;
      type: string;
      status: "received" | "processing" | "needs_review" | "duplicate" | "approved" | "exported" | "rejected" | "failed";
      fields: Record<string, {
        value: unknown;
        confidence: "high" | "review";
        evidence?: {
          page: number;
          quote: string;
        };
        issue?: string;
      }>;
      failedRules: {
        id: string;
        message: string;
      }[];
      corrections: {
        field: string;
        from: unknown;
        to: unknown;
        by: string;
        at: string;
      }[];
      createdAt: string;
      pages?: {
        from: number;
        to: number;
      };
      warnings?: string[];
      duplicateKey?: string;
      duplicateOf?: string;
      derived?: Record<string, string>;
      revision?: number;
      decision?: {
        action: "approved" | "rejected";
        by: string;
        at: string;
        note?: string;
      };
      exports?: Record<string, string>;
    };
  };
  "POST /v1/documents/{id}/retry": {
    query: never;
    body: never;
    answer: {
      id: string;
      conversationId?: string;
      fileName: string;
      type: string;
      status: "received" | "processing" | "needs_review" | "duplicate" | "approved" | "exported" | "rejected" | "failed";
      fields: Record<string, {
        value: unknown;
        confidence: "high" | "review";
        evidence?: {
          page: number;
          quote: string;
        };
        issue?: string;
      }>;
      failedRules: {
        id: string;
        message: string;
      }[];
      corrections: {
        field: string;
        from: unknown;
        to: unknown;
        by: string;
        at: string;
      }[];
      createdAt: string;
      pages?: {
        from: number;
        to: number;
      };
      warnings?: string[];
      duplicateKey?: string;
      duplicateOf?: string;
      derived?: Record<string, string>;
      revision?: number;
      decision?: {
        action: "approved" | "rejected";
        by: string;
        at: string;
        note?: string;
      };
      exports?: Record<string, string>;
    };
  };
}
