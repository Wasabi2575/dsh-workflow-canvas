    // === SECTION: templates — built-in starter templates ===
    /** Starter templates shipped with the plugin so new users can try one click away. */
    function builtinTemplates(lang, direction) {
      const en = lang === 'en';
      const sweNodes = [
        {
          id: 'lead', kind: 'lead', label: 'Lead', y: 0,
          task: en
            ? 'Add a rate-limiting middleware to this service: scan codebase patterns and API constraints in parallel, synthesize a structured change spec, pause for my sign-off, implement core code and tests/docs in parallel, run an independent review, and hand off for final ship check.'
            : '给现有项目新增「请求限流中间件」：先并行摸清代码库结构与接口约束，收敛结构化变更方案，我拍板后并行完成核心实现与单测文档，最后独立审查并交我终审交付。',
          provider: '', model: '', role: '',
        },
        {
          id: 'swe_risk', kind: 'agent', y: 0,
          label: en ? 'Constraints & Risks' : '约束与风险',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false,
          role: en
            ? 'Read-only audit of public APIs, error semantics, config conventions and test gaps; list invariants that must not break.'
            : '只读排查相关接口契约、错误码约定、配置方式与测试覆盖缺口，列出绝不能破坏的边界与不变量（不改文件）。',
        },
        {
          id: 'swe_scan', kind: 'agent', y: 100,
          label: en ? 'Codebase Scan' : '代码库摸底',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: true,
          role: en
            ? 'Read-only scan to locate entry points, middleware chain, key symbols and local conventions; output an impacted file map.'
            : '只读定位相关模块入口、中间件链路、关键符号和代码风格约定，输出受影响文件清单（不改文件，保留会话供实现复用）。',
        },
        {
          id: 'swe_spec', kind: 'agent', y: 0,
          label: en ? 'Change Spec' : '变更方案',
          provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false,
          role: en
            ? 'Pure reasoning: merge both scans into a structured JSON spec { filesToChange, publicApi, edgeCases, testPlan, nonGoals }.'
            : '纯推理收敛两份摸底结果，输出结构化 JSON 方案（含 filesToChange、publicApi、edgeCases、testPlan 与 nonGoals）。',
        },
        {
          id: 'swe_plan_gate', kind: 'lead', y: 0,
          label: en ? 'Lead Sign-Off' : 'Lead 拍板',
          provider: '', model: '',
          role: en
            ? 'Review the structured spec, lock down scope and non-goals, and split file ownership cleanly for parallel implementation.'
            : '评审结构化变更方案，敲定实现边界与不做的事，明确源码与测试/文档的改动范围后放行。',
        },
        {
          id: 'swe_tests', kind: 'agent', y: 0,
          label: en ? 'Tests & Docs' : '单测与文档',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false,
          role: en
            ? 'Edit test files and docs only (never touch source code): write unit/edge-case tests and usage notes matching the signed-off spec.'
            : '仅修改测试文件与使用文档（绝不改业务源码）：按拍板方案补齐边界单测用例与配置说明，确保无写冲突。',
        },
        {
          id: 'swe_impl', kind: 'agent', y: 100,
          label: en ? 'Core Implement' : '核心实现',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: true,
          role: en
            ? 'Continue inside the Codebase Scan session: edit source files only to implement the approved spec, run checks, and summarize changed files.'
            : '延续「代码库摸底」热会话直接动手（免重复扫库）：仅修改业务源码落实拍板方案，自测并汇报改动清单。',
        },
        {
          id: 'swe_review', kind: 'agent', y: 0,
          label: en ? 'Code Review' : '独立审查',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false,
          role: en
            ? 'Fresh-context review (do not edit code): run the full test suite, inspect git diff for regressions and edge cases, and output a structured JSON verdict.'
            : '全新上下文独立审查（不改代码）：运行完整测试套件并审查 diff，排查回归风险与边界遗漏，输出结构化审查结论。',
        },
        {
          id: 'swe_ship_gate', kind: 'lead', y: 0,
          label: en ? 'Lead Ship Gate' : 'Lead 终审',
          provider: '', model: '',
          role: en
            ? 'Decide ship vs fix from the review verdict; if minor fixes are needed, message the handed-over Core Implement session directly.'
            : '依据结构化审查结论拍板是否交付；若有小问题，直接通过交接的「核心实现」紫线会话下达就地修复。',
        },
      ];
      const sweEdges = [
        { id: 's1', from: 'lead', to: 'swe_risk', type: 'prompt' },
        { id: 's2', from: 'lead', to: 'swe_scan', type: 'prompt' },
        { id: 's3', from: 'swe_risk', to: 'swe_spec', type: 'prompt' },
        { id: 's4', from: 'swe_scan', to: 'swe_spec', type: 'prompt' },
        { id: 's5', from: 'swe_spec', to: 'swe_plan_gate', type: 'structured' },
        { id: 's6', from: 'swe_plan_gate', to: 'swe_tests', type: 'prompt' },
        { id: 's7', from: 'swe_plan_gate', to: 'swe_impl', type: 'prompt' },
        { id: 's8', from: 'swe_scan', to: 'swe_impl', type: 'session-ref' },
        { id: 's9', from: 'swe_tests', to: 'swe_review', type: 'prompt' },
        { id: 's10', from: 'swe_impl', to: 'swe_review', type: 'prompt' },
        { id: 's11', from: 'swe_review', to: 'swe_ship_gate', type: 'structured' },
        { id: 's12', from: 'swe_impl', to: 'swe_ship_gate', type: 'session-ref' },
      ];
      const prdNodes = [
        { id: 'lead', kind: 'lead', label: 'Lead', task: en ? 'Turn this PRD into an implementation plan: run three parallel researches (competitors, feasibility, cost), synthesize a structured plan, pause for my decision, then build code, docs and a test checklist in parallel before my final review.' : '把这份 PRD 变成可实施方案：先并行做三项调研（竞品、技术可行性、成本），合成一份结构化方案，我拍板后并行产出代码与文档、并按方案生成测试清单，最后我终审。', provider: '', model: '', role: '' },
        { id: 'n_comp', kind: 'agent', label: en ? 'Competitors' : '竞品调研', provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false, role: en ? 'Research how similar products solve this and list key trade-offs.' : '调研同类产品的做法，列出优缺点与差异化机会。' },
        { id: 'n_tech', kind: 'agent', label: en ? 'Feasibility' : '技术可行性', provider: '', model: '', reasoning: '', preset: 'standard', keepSession: true, role: en ? 'Assess whether our current stack can support it and identify key risks.' : '评估现有技术栈能否实现，指出核心难点与依赖。' },
        { id: 'n_cost', kind: 'agent', label: en ? 'Cost Estimate' : '成本估算', provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false, role: en ? 'Estimate effort, timeline, and external dependencies.' : '估算人力、时间与依赖，给出保守与乐观两档评估。' },
        { id: 'n_synth', kind: 'agent', label: en ? 'Plan Synthesis' : '方案合成', provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false, role: en ? 'Merge the three research inputs into one actionable structured plan with options, steps and risks.' : '合并三份调研为一份可执行的结构化方案（含备选路线、steps 与 risks）。' },
        { id: 'n_decide', kind: 'lead', label: en ? 'Lead Decision' : 'Lead 拍板', provider: '', model: '', role: en ? 'Pick one route from the synthesized plan and define scope & non-goals.' : '从合成方案里选定一条路线，写清实施边界与不做的事。' },
        { id: 'n_tests', kind: 'agent', label: en ? 'Test Checklist' : '测试清单', provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false, role: en ? 'Continue from the synthesized plan and derive acceptance tests covering steps & risks.' : '基于方案中的 steps 与 risks 生成可验证的验收测试清单。' },
        { id: 'n_code', kind: 'agent', label: en ? 'Write Code' : '写代码', provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false, role: en ? 'Implement the core changes following the approved plan.' : '按拍板后的方案实现核心改动并自测。' },
        { id: 'n_docs', kind: 'agent', label: en ? 'Write Docs' : '写文档', provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false, role: en ? 'Write user-facing usage notes and changelog.' : '写使用说明与变更记录，面向使用者而非开发者。' },
        { id: 'n_final', kind: 'lead', label: en ? 'Lead Final Review' : 'Lead 终审', provider: '', model: '', role: en ? 'Verify code, docs and test checklist align with the plan and give a ship/no-ship call.' : '核对代码、文档、测试清单三者是否对齐方案，给出能否交付的结论。' },
      ];
      const prdEdges = [
        { id: 't1', from: 'lead', to: 'n_comp', type: 'prompt' },
        { id: 't2', from: 'lead', to: 'n_tech', type: 'prompt' },
        { id: 't3', from: 'lead', to: 'n_cost', type: 'prompt' },
        { id: 't4', from: 'n_comp', to: 'n_synth', type: 'prompt' },
        { id: 't5', from: 'n_tech', to: 'n_synth', type: 'prompt' },
        { id: 't6', from: 'n_cost', to: 'n_synth', type: 'prompt' },
        { id: 't7', from: 'n_synth', to: 'n_decide', type: 'structured' },
        { id: 't8', from: 'n_synth', to: 'n_tests', type: 'session-ref' },
        { id: 't9', from: 'n_decide', to: 'n_code', type: 'prompt' },
        { id: 't10', from: 'n_decide', to: 'n_docs', type: 'prompt' },
        { id: 't11', from: 'n_code', to: 'n_final', type: 'prompt' },
        { id: 't12', from: 'n_tests', to: 'n_final', type: 'prompt' },
        { id: 't13', from: 'n_docs', to: 'n_final', type: 'prompt' },
      ];
      const abNodes = [
        { id: 'lead', kind: 'lead', label: 'Lead', task: '', provider: '', model: '', role: '' },
        { id: 'n_a', kind: 'agent', label: en ? 'Option A (Safe)' : '方案 A（稳健）', provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false, role: en ? 'Propose a low-risk, minimal-change solution.' : '提出低风险、改动最小的稳健方案。' },
        { id: 'n_b', kind: 'agent', label: en ? 'Option B (Bold)' : '方案 B（创新）', provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false, role: en ? 'Propose a high-leverage alternative with better long-term payoff.' : '提出上限更高、长期收益更大的进阶方案。' },
        { id: 'n_pick', kind: 'lead', label: en ? 'Lead Pick' : 'Lead 拍板', provider: '', model: '', role: en ? 'Compare both options and pick the direction to execute.' : '对比两份方案，选定最终路线并补充约束。' },
        { id: 'n_exec', kind: 'agent', label: en ? 'Execute' : '执行落地', provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false, role: en ? 'Deliver the chosen solution end to end.' : '按照拍板路线完成最终交付。' },
        { id: 'n_review', kind: 'lead', label: en ? 'Lead Review' : 'Lead 验收', provider: '', model: '', role: en ? 'Verify the deliverable matches the chosen direction and sign off.' : '核对最终产出是否符合拍板方向，确认无误后交付。' },
      ];
      const abEdges = [
        { id: 'a1', from: 'lead', to: 'n_a', type: 'prompt' },
        { id: 'a2', from: 'lead', to: 'n_b', type: 'prompt' },
        { id: 'a3', from: 'n_a', to: 'n_pick', type: 'prompt' },
        { id: 'a4', from: 'n_b', to: 'n_pick', type: 'prompt' },
        { id: 'a5', from: 'n_pick', to: 'n_exec', type: 'prompt' },
        { id: 'a6', from: 'n_exec', to: 'n_review', type: 'prompt' },
      ];
      const condNodes = [
        {
          id: 'lead', kind: 'lead', label: 'Lead', y: 0,
          task: en
            ? 'Run project tests and checks, then route automatically: if everything passes, draft release notes; if anything fails, diagnose root causes and propose a fix patch before final review.'
            : '先运行项目测试与构建自检，再根据结果自动分流：全部通过则整理发布说明；存在失败则定位根因并给出修复方案，最后由我终审。',
          provider: '', model: '', role: '',
        },
        {
          id: 'c_run', kind: 'agent', y: 0,
          label: en ? 'Run & Verify' : '执行与自检',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false,
          role: en
            ? 'Run tests/checks and report exact pass/fail status, error logs, and affected files.'
            : '执行测试或验证命令，如实汇报通过/失败状态、报错日志与受影响文件。',
        },
        {
          id: 'c_gate', kind: 'condition', y: 0,
          label: en ? 'Checks Passed?' : '是否通过？',
          provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false,
          role: en
            ? 'Return pass=true if upstream tests/checks all passed with no errors; return pass=false on any failure or incomplete delivery.'
            : '判断上游执行与自检是否全部通过且无报错；全部通过返回 true，存在失败或未完全交付返回 false。',
        },
        {
          id: 'c_yes', kind: 'agent', y: 0,
          label: en ? 'Pass: Draft Release' : '通过：整理交付',
          provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false,
          role: en
            ? 'Summarize verified changes and draft concise release notes ready to ship.'
            : '汇总已验证的改动内容，起草简洁清晰的发布说明与交付清单。',
        },
        {
          id: 'c_no', kind: 'agent', y: 100,
          label: en ? 'Fail: Diagnose & Fix' : '失败：定位修复',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false,
          role: en
            ? 'Inspect the failure logs, identify root causes, and implement or propose a targeted fix.'
            : '排查失败日志、定位根因，并完成或给出最小范围的修复补丁。',
        },
        {
          id: 'c_final', kind: 'lead', y: 0,
          label: en ? 'Lead Final Review' : 'Lead 终审',
          provider: '', model: '',
          role: en
            ? 'Review the chosen branch outcome and decide whether to ship or re-run.'
            : '查看命中的分支产出，确认可直接交付或安排下一轮修复。',
        },
      ];
      const condEdges = [
        { id: 'cd1', from: 'lead', to: 'c_run', type: 'prompt' },
        { id: 'cd2', from: 'c_run', to: 'c_gate', type: 'prompt' },
        { id: 'cd3', from: 'c_gate', to: 'c_yes', type: 'prompt', branch: 'true' },
        { id: 'cd4', from: 'c_gate', to: 'c_no', type: 'prompt', branch: 'false' },
        { id: 'cd5', from: 'c_yes', to: 'c_final', type: 'prompt' },
        { id: 'cd6', from: 'c_no', to: 'c_final', type: 'prompt' },
      ];
      const loopNodes = [
        {
          id: 'lead', kind: 'lead', label: 'Lead', y: 0,
          task: en
            ? 'Ship OAuth login end-to-end: scan codebase and security constraints in parallel, pause for my sign-off, build core code and tests/docs concurrently with an automated retry loop if checks fail, then deliver to final review.'
            : '端到端交付 OAuth 登录模块：先并行摸底代码库与安全约束，我拍板后并行开发实现与文档用例；质量门禁未通过则带反馈自动回环修复（最多 3 轮），通过后直达终审交付。',
          refs: ['AGENTS.md', 'docs/auth-spec.md'],
          provider: '', model: '', role: '',
        },
        {
          id: 'lp_scan', kind: 'agent', y: 0,
          label: en ? 'Codebase Scan' : '代码库摸底',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: true,
          role: en
            ? 'Locate auth routes, session middleware and conventions; keep warm session for Core Implement.'
            : '定位鉴权路由、会话中间件与工程约定，保留热会话供核心实现无缝续接。',
        },
        {
          id: 'lp_risk', kind: 'agent', y: 100,
          label: en ? 'Security Spec' : '安全与约束',
          provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false,
          refs: ['docs/security.md'],
          role: en
            ? 'Read-only threat check (CSRF, PKCE, token rotation); output structured JSON spec.'
            : '只读梳理 CSRF、PKCE 与令牌轮换约束，输出结构化 JSON 方案。',
        },
        {
          id: 'lp_signoff', kind: 'lead', y: 0,
          label: en ? 'Lead Sign-Off' : 'Lead 拍板',
          provider: '', model: '',
          role: en
            ? 'Review structured spec, confirm scope and non-goals, then release parallel delivery.'
            : '评审结构化安全方案，锁定改动边界与不做的事，放行并行实现。',
        },
        {
          id: 'lp_impl', kind: 'agent', y: 0,
          label: en ? 'Core Implement' : '核心实现与自测',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: true,
          role: en
            ? 'Continue inside scan session to implement OAuth flow and run tests; on retry rounds fix reported defects directly.'
            : '沿用摸底热会话实现 OAuth 流程并跑测试；若被打回则按反馈定点修复。',
        },
        {
          id: 'lp_docs', kind: 'agent', y: 100,
          label: en ? 'Docs & Checklist' : '文档与验收清单',
          provider: '', model: '', reasoning: '', preset: 'standard', keepSession: false,
          role: en
            ? 'Update config docs and acceptance checklist in parallel (never touch source files).'
            : '并行补齐配置文档与验收清单（不改业务源码，与回环实现互不干扰）。',
        },
        {
          id: 'lp_gate', kind: 'condition', y: 0,
          label: en ? 'Quality Gate' : '质量门禁',
          provider: '', model: '', reasoning: '', preset: 'minimal', keepSession: false,
          branches: [
            { id: 'true', label: en ? 'Pass' : '通过' },
            { id: 'false', label: en ? 'Fix Loop' : '打回修复' },
          ],
          role: en
            ? 'Verify test results and security checklist; route to Pass only when clean, otherwise return actionable fix feedback.'
            : '核验测试结果与安全清单；全部通过走「通过」，否则走「打回修复」并附具体修复理由。',
        },
        {
          id: 'lp_final', kind: 'lead', y: 0,
          label: en ? 'Lead Ship Gate' : 'Lead 终审交付',
          provider: '', model: '',
          role: en
            ? 'Combine verified implementation and docs into final release summary.'
            : '汇聚通过门禁的实现与文档，给出最终交付结论。',
        },
      ];
      const loopEdges = [
        { id: 'lp1', from: 'lead', to: 'lp_scan', type: 'prompt' },
        { id: 'lp2', from: 'lead', to: 'lp_risk', type: 'prompt' },
        { id: 'lp3', from: 'lp_scan', to: 'lp_signoff', type: 'prompt' },
        { id: 'lp4', from: 'lp_risk', to: 'lp_signoff', type: 'structured' },
        { id: 'lp5', from: 'lp_signoff', to: 'lp_impl', type: 'prompt' },
        { id: 'lp6', from: 'lp_scan', to: 'lp_impl', type: 'session-ref' },
        { id: 'lp7', from: 'lp_signoff', to: 'lp_docs', type: 'prompt' },
        { id: 'lp8', from: 'lp_impl', to: 'lp_gate', type: 'prompt' },
        { id: 'lp9', from: 'lp_gate', to: 'lp_final', type: 'prompt', branch: 'true' },
        { id: 'lp10', from: 'lp_gate', to: 'lp_impl', type: 'prompt', branch: 'false', loop: true, maxIterations: 3 },
        { id: 'lp11', from: 'lp_docs', to: 'lp_final', type: 'prompt' },
      ];
      // Align the loop pair (lp_impl -> lp_gate) on the outer rail side (top in lr, right in tb)
      // so the dashed loop frame and outer bypass arc never overlap the parallel bypass node lp_docs.
      const loopLaid = layoutGraph(loopNodes, loopEdges, direction).map((n) => ({ ...n }));
      const lpById = new Map(loopLaid.map((n) => [n.id, n]));
      if (direction === 'tb') {
        const leftX = Math.min(lpById.get('lp_impl').x, lpById.get('lp_docs').x);
        const rightX = Math.max(lpById.get('lp_impl').x, lpById.get('lp_docs').x);
        lpById.get('lp_docs').x = leftX;
        lpById.get('lp_impl').x = rightX;
        lpById.get('lp_gate').x = rightX;
      } else {
        lpById.get('lp_gate').y = lpById.get('lp_impl').y - 8;
        lpById.get('lp_docs').y = Math.max(lpById.get('lp_docs').y, lpById.get('lp_gate').y + nodeHeight(lpById.get('lp_gate')) + 64);
      }
      return [
        {
          id: 'tpl-swe',
          name: en ? 'SWE: Scan → Build → Review' : '软件工程：摸底 → 实现 → 审查',
          nodes: layoutGraph(sweNodes, sweEdges, direction),
          edges: sweEdges,
        },
        {
          id: 'tpl-prd',
          name: en ? 'PRD: Research → Build → Ship' : 'PRD：调研 → 拍板 → 产出',
          nodes: layoutGraph(prdNodes, prdEdges, direction),
          edges: prdEdges,
        },
        {
          id: 'tpl-ab',
          name: en ? 'Options: Compare → Pick → Run' : '方案对比：并行 → 拍板 → 执行',
          nodes: layoutGraph(abNodes, abEdges, direction),
          edges: abEdges,
        },
        {
          id: 'tpl-cond',
          name: en ? 'Branch: Run → Gate → Review' : '条件分支：执行 → 分流 → 终审',
          nodes: layoutGraph(condNodes, condEdges, direction),
          edges: condEdges,
        },
        {
          id: 'tpl-loop',
          name: en ? 'Loop: Scan → Build ↺ Gate' : '回环修复：摸底 → 实现 ↺ 门禁',
          nodes: loopLaid,
          edges: loopEdges,
        },
      ];
    }

