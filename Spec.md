# Plaudit — Software Requirements Specification

## 1. Development objective

Build a production-quality Atlassian Forge application called Plaudit that observes existing business workflows, constructs a data-driven digital twin, and simulates the introduction of new technologies to evaluate their potential operational and financial impact.

The application must be functional, installable inside Jira, and suitable for submission to Atlassian Codegeist 2026.

Prioritize working integrations, accurate simulation, transparent assumptions, and a polished user experience over unnecessary features.

## 2. Core product principles

- Observe real workflows rather than requiring users to manually construct them.
- Use historical operational data to establish a baseline.
- Model human and technological interactions independently.
- Simulate proposed technologies before deployment.
- Quantify uncertainty instead of presenting speculative predictions as facts.
- Compare operational improvements against implementation costs.
- Make every simulation reproducible.
- Maintain a technology-neutral architecture so future integrations are not limited to Atlassian.

## 3. Technology stack

### Atlassian integration

- Atlassian Forge
- Jira Service Management
- Jira Cloud REST API
- Forge product event triggers
- Forge Custom UI
- Forge storage
- Atlassian Rovo, where available

### Frontend

- React
- TypeScript
- Atlassian Design System
- React Flow for workflow visualization
- Recharts for analytical visualizations

### Simulation backend

- Python
- FastAPI
- SimPy for discrete-event simulation
- NumPy
- Pydantic
- LLM provider abstraction

### Infrastructure

- Forge-hosted frontend and integration layer
- Railway-hosted simulation engine, subject to competition requirements
- PostgreSQL if external persistent storage becomes necessary
- GitHub
- Pytest and Vitest

Prefer Forge-native storage and services where practical. Avoid unnecessary infrastructure and dependencies.

## 4. System architecture

Separate the system into six modules:

1. Workflow observation engine
2. Workflow reconstruction engine
3. Technology profiling engine
4. Simulation engine
5. Evaluation and financial analysis engine
6. Presentation and reporting engine

Each module must expose clearly defined interfaces and be independently testable.

The simulation engine must not depend directly on Jira-specific data structures. Jira data must first be normalized into a generic workflow schema.

## 5. Atlassian integration

### Jira Service Management

Use Jira Service Management as the initial operational environment.

Collect available data from authorized projects:

- Issue identifiers
- Issue creation timestamps
- Resolution timestamps
- Status transition histories
- Issue types
- Request types
- Priorities
- Assignment histories
- Comments and interaction timestamps
- Worklogs, when available
- Reopened tickets
- Relevant SLA information
- Dependencies between issues

Do not assume that all fields are available for every project.

### Forge

Create an installable Forge application containing:

- Jira project page
- React Custom UI
- Backend resolvers
- Jira API client
- Product event subscriptions
- Persistent configuration
- Simulation job management
- Secure communication with the simulation backend

All API access must respect Atlassian permissions.

### Rovo

Implement an optional Rovo agent named Plaudit Analyst.

The agent should support questions such as:

- Where are the biggest bottlenecks in this workflow?
- What would happen if we introduced an AI triage agent?
- What automation accuracy would be required to break even?
- How would reducing response times affect our SLA compliance?
- Why does this proposed pilot have a low probability of success?

The agent must retrieve actual simulation results through defined actions. It must not independently invent numerical projections.

## 6. Workflow observation engine

### FR-001: Historical ingestion

Users must be able to select an authorized Jira project and import historical issues within a configurable date range.

Default historical period: 90 days.

Retrieve paginated issue data and relevant changelog histories.

Display:

- Number of imported issues
- Number of observed workflow transitions
- Historical coverage
- Missing data
- Data quality warnings
- Import progress
- Last synchronization time

### FR-002: Continuous monitoring

Subscribe to supported Jira product events through Forge.

Capture:

- Issue creation
- Issue updates
- Status transitions
- Assignment changes, when observable
- Resolution and reopening events

Use incremental API synchronization to reconcile missed events.

All ingestion operations must be idempotent. Duplicate events must not create duplicate workflow observations.

### FR-003: Workflow event normalization

Convert incoming events into a standardized model.

Each event should contain:

- Event ID
- Installation ID
- Project ID
- Case ID
- Event type
- Activity
- Timestamp
- Previous state
- New state
- Pseudonymized actor ID
- Actor type
- Relevant metadata
- Source system

Sort events chronologically within each case.

The normalized schema must be extensible to additional software integrations.

## 7. Workflow reconstruction engine

### FR-004: Process discovery

Analyze historical events to construct a directed workflow graph.

Each node represents an operational activity or status.

Each edge represents an observed transition between activities.

Calculate:

- Transition frequency
- Transition probability
- Average elapsed time
- Median elapsed time
- 90th percentile elapsed time
- Rework frequency
- Loop frequency
- Case completion frequency

Support branching, repeated activities, escalation, and ticket reopening.

### FR-005: Time modeling

Distinguish between:

- Active processing time
- Queue waiting time
- Handoff delay
- External dependency delay
- Total elapsed cycle time

Use worklogs or other explicit timing observations when available.

When only status transition timestamps are available, label the measured duration as elapsed time.

Do not treat elapsed time as verified employee labor time.

Unknown processing-time parameters must be configurable and explicitly identified as assumptions.

### FR-006: Baseline generation

Construct a baseline workflow model containing:

- Arrival rate and arrival-time distribution
- Task categories
- Activity duration distributions
- Transition probabilities
- Human resource pools
- Resource capacities
- Working schedules
- Queue disciplines
- Rework probabilities
- Escalation probabilities

Prefer empirical distributions derived from historical data. Use configurable statistical distributions when observations are insufficient.

### FR-007: Bottleneck detection

Identify activities associated with:

- High waiting times
- Large queues
- Frequent handoffs
- Excessive rework
- High variability
- High resource utilization
- SLA breaches

Rank bottlenecks by their measurable effect on overall workflow performance.

## 8. Technology profiling engine

### FR-008: Create a proposed technology

Users must be able to define a technology they are considering implementing.

Required inputs:

- Technology name
- Description
- Technology category
- Target workflow activities
- Intended operational improvement
- Eligible task types
- Expected adoption rate
- Expected processing time
- Success probability
- Escalation probability
- Failure recovery time
- Implementation cost
- Recurring operating cost
- Cost per execution
- Human oversight requirements

Technology categories:

- AI customer support agent
- AI ticket classification agent
- AI document-processing system
- AI recommendation assistant
- Conventional automation
- Custom technology

### FR-009: AI-assisted configuration

Allow users to describe a proposed technology in natural language.

Example:

"We want to introduce an AI agent that automatically classifies incoming IT support tickets, assigns their priority, and routes them to the correct department."

An LLM should convert this description into a proposed structured technology profile.

The generated profile must be editable.

All AI-generated performance assumptions must be labeled as estimates requiring user approval.

### FR-010: Technology intervention types

Support the following configurable interventions:

- Replace an existing activity
- Accelerate an existing activity
- Insert a new activity
- Change the probability of a workflow transition
- Automatically resolve eligible cases
- Route cases to different resources
- Increase or decrease resource capacity
- Introduce human review or verification

Users must be able to specify precisely where a technology intervenes within the existing workflow graph.

## 9. Technology benchmarking

### FR-011: Historical task replay

Allow users to select historical tickets and evaluate a proposed AI technology in a controlled environment.

For the MVP, support AI ticket classification and routing.

Provide historical ticket information without revealing the known outcome to the evaluated model.

Ask the AI system to produce:

- Predicted classification
- Predicted priority
- Recommended routing destination
- Confidence estimate
- Escalation decision

Compare its outputs against held-out historical labels.

Historical labels are comparison targets, not necessarily perfect ground truth.

### FR-012: Measure actual performance

Record:

- Actual inference latency
- Classification accuracy
- Routing agreement
- Precision
- Recall
- F1 score
- Escalation rate
- Invalid response rate
- Execution cost, when available

Use measured benchmark results to populate technology profile parameters.

Allow manual overrides, but clearly indicate which values are measured and which are assumed.

Do not execute AI recommendations against live Jira issues.

## 10. Simulation engine

### FR-013: Discrete-event simulation

Implement a discrete-event simulation using SimPy or an equivalent engine.

Represent:

- Incoming cases
- Human workers
- Technology agents
- Activities
- Processing times
- Task queues
- Resource capacity
- Routing decisions
- External delays
- Escalations
- Failures and retries

A human worker must be modeled as a capacity-constrained resource.

A technology agent must have configurable processing time, concurrency, availability, accuracy, and failure behavior.

Simulated cases must move through the workflow according to the reconstructed transition model.

### FR-014: Baseline scenario

Simulate existing operations without introducing the proposed technology.

The baseline must use the same initial conditions and workload assumptions as the technology-assisted scenario.

### FR-015: Technology-assisted scenario

Apply the proposed technology's interventions to a copy of the baseline workflow.

Simulate the resulting changes to:

- Processing speed
- Human workload
- Queue sizes
- Resource contention
- Case routing
- Failure and rework
- Escalation
- Overall completion time

If the technology fails to complete an activity, route the case through its configured recovery or escalation path.

Failures must incur their associated latency, labor, and cost.

### FR-016: Human-technology interactions

Represent interactions between humans and technology explicitly.

For example:

1. Technology receives a task.
2. Technology processes the task.
3. Technology produces an output.
4. Human review occurs if required.
5. The output is accepted, rejected, or escalated.
6. The workflow continues.

Account for delays introduced by human oversight rather than assuming automation always improves performance.

### FR-017: Monte Carlo simulation

Run repeated simulations using different seeded random sequences.

Default configuration:

- 30-day simulated operating period
- 100 replications
- Configurable workload
- Configurable worker capacity
- Configurable random seed

Use paired random seeds and equivalent incoming workloads for baseline and technology-assisted scenarios.

Calculate distributions across independent replications.

Ensure identical inputs and random seeds produce reproducible results.

Long-running simulations must execute asynchronously and expose job progress.

### FR-018: Simulation outputs

Calculate:

- Mean resolution time
- Median resolution time
- 90th percentile resolution time
- Completed cases
- Unresolved backlog
- Throughput
- Average queue length
- Resource utilization
- Estimated human labor hours
- Escalation rate
- Rework rate
- SLA compliance
- Operating costs

Only calculate labor savings when the underlying labor-time assumptions are available.

## 11. Financial evaluation engine

### FR-019: Cost modeling

Calculate baseline operating cost using configured labor rates and other existing costs.

Calculate technology-assisted operating cost using:

- Remaining human labor
- Technology subscription costs
- Per-execution costs
- Oversight costs
- Failure recovery costs
- Implementation costs

Avoid double-counting labor savings and productivity improvements.

Separate released employee capacity from actual cash savings.

### FR-020: ROI calculation

Calculate:

Monthly net benefit = monthly realized benefit − incremental monthly operating cost

Annual net benefit = 12 × monthly net benefit − one-time implementation cost

First-year ROI = annual net benefit / total incremental first-year technology cost

Payback period = implementation cost / monthly net benefit

If the denominator is zero or the net benefit is nonpositive, display the appropriate undefined or no-payback state.

### FR-021: Probability of success

Allow users to define pilot success criteria.

Examples:

- Reduce median resolution time by at least 20%.
- Improve SLA compliance by at least 10 percentage points.
- Generate positive annual net benefit.
- Reduce human workload without increasing rework.

Calculate the percentage of simulation replications satisfying all selected criteria.

Label this value as a model-estimated probability conditional on the simulation assumptions.

### FR-022: Sensitivity analysis

Determine how outcomes change when varying:

- AI accuracy
- Adoption rate
- Processing latency
- Human oversight requirements
- Technology cost
- Incoming workload
- Worker availability

Identify break-even thresholds.

Example:

"The proposed technology becomes financially beneficial when its successful automation rate exceeds 42%, given the current cost and workload assumptions."

## 12. Validation engine

### FR-023: Baseline backtesting

Divide historical cases chronologically into training and holdout datasets.

Use training data to construct the baseline.

Use holdout data to evaluate:

- Predicted versus observed throughput
- Predicted versus observed resolution times
- Predicted versus observed backlog
- Predicted versus observed SLA compliance

Prevent future information from leaking into the training dataset.

Calculate available error metrics and display validation limitations.

### FR-024: Data confidence assessment

Provide a data quality assessment based on:

- Sample size
- Historical coverage
- Missing timestamps
- Missing labor measurements
- Baseline model error
- Technology benchmark coverage

Display uncertainty, missing measurements, and assumptions.

Do not represent heuristic confidence scores as statistically calibrated probabilities.

### FR-025: Post-pilot validation

Future functionality should allow users to import actual pilot outcomes and compare them against predicted outcomes.

Store the original prediction, technology configuration, and simulation seed so the comparison is reproducible.

This is a stretch goal rather than a mandatory MVP requirement.

## 13. User interface

Build a professional, responsive enterprise dashboard using Forge Custom UI.

### Page 1: Overview

Display:

- Connected Jira project
- Monitoring status
- Imported cases
- Last synchronization
- Average cycle time
- Detected bottlenecks
- Existing simulations
- Data quality warnings

Primary action: Create simulation.

### Page 2: Workflow Explorer

Display an interactive directed workflow graph.

Nodes should show:

- Activity name
- Case volume
- Median elapsed duration
- Rework frequency
- Bottleneck indicators

Edges should display transition frequencies and probabilities.

Selecting a node opens a detail panel containing relevant historical observations and distribution charts.

### Page 3: Technology Lab

Allow users to:

- Define a proposed technology
- Generate a profile using AI
- Select target workflow activities
- Configure technology performance
- Benchmark the technology against historical tasks
- Review assumptions

Include a visual preview of how the proposed intervention modifies the existing workflow.

### Page 4: Simulation Builder

Allow users to configure:

- Simulation duration
- Number of replications
- Workload
- Human resource capacity
- Technology configuration
- Financial assumptions
- Success criteria

Display a clear review of inputs before running.

### Page 5: Results

Display baseline and technology-assisted scenarios side by side.

Include:

- Performance comparison cards
- Workflow graph comparison
- Resolution-time distributions
- Queue-size charts
- Resource utilization charts
- Cost breakdown
- ROI forecast
- Probability of meeting success criteria
- Sensitivity analysis
- Break-even thresholds
- Baseline validation results
- Assumptions and limitations

Provide a recommendation of:

- Proceed to a controlled pilot
- Revise the proposed technology
- Gather more evidence before proceeding

Recommendations must reference actual simulation outputs and must not claim that the pilot is guaranteed to succeed.

### Page 6: Simulation History

Users must be able to view, reopen, compare, and delete previous simulation runs.

Persist the configuration, model version, random seed, results, and execution timestamp for each run.

## 14. Data models

### WorkflowEvent

- id
- installationId
- projectId
- caseId
- activity
- eventType
- timestamp
- actorId
- actorType
- previousState
- newState
- metadata

### WorkflowModel

- id
- projectId
- version
- activities
- transitions
- arrivalDistribution
- resourcePools
- trainingPeriod
- validationMetrics
- assumptions

### TechnologyProfile

- id
- name
- description
- category
- interventions
- successProbability
- processingTimeDistribution
- concurrency
- adoptionRate
- escalationProbability
- oversightRequirements
- costConfiguration
- benchmarkResults

### SimulationRun

- id
- installationId
- projectId
- workflowModelId
- technologyProfileSnapshot
- simulationConfiguration
- randomSeed
- modelVersion
- status
- progress
- baselineResults
- technologyResults
- financialResults
- sensitivityResults
- assumptions
- createdAt
- completedAt

### BenchmarkRun

- id
- technologyProfileId
- datasetVersion
- modelIdentifier
- sampleSize
- accuracy
- precision
- recall
- f1
- latencyDistribution
- escalationRate
- executionCost
- createdAt

Use versioned schemas and validate all inputs at API boundaries.

## 15. Backend interfaces

Implement the following logical API operations.

### Workflow

- POST /workflows/import
- POST /workflows/events
- GET /workflows/{id}
- POST /workflows/{id}/reconstruct
- GET /workflows/{id}/bottlenecks
- POST /workflows/{id}/validate

### Technology

- POST /technologies
- GET /technologies/{id}
- PATCH /technologies/{id}
- POST /technologies/generate-profile
- POST /technologies/{id}/benchmark

### Simulation

- POST /simulations
- GET /simulations/{id}
- GET /simulations/{id}/status
- GET /simulations/{id}/results
- POST /simulations/{id}/cancel
- DELETE /simulations/{id}

These interfaces may be implemented through Forge resolvers and internal service calls rather than public HTTP endpoints where appropriate.

Return consistent structured errors.

Never expose unauthenticated endpoints that provide customer workflow data.

## 16. Repository structure

    plaudit/
      manifest.yml
      SPEC.md
      README.md
      src/
        resolvers/
        integrations/
          jira/
        events/
        services/
        storage/
        security/
        rovo/
      static/
        frontend/
          src/
            pages/
            components/
            hooks/
            services/
            types/
      simulation/
        app/
          api/
          models/
          process_discovery/
          engine/
          distributions/
          benchmarking/
          economics/
          validation/
        tests/
        requirements.txt
        Dockerfile
      shared/
        schemas/
      fixtures/
      docs/
        architecture.md
        assumptions.md
        installation.md
        demo.md

Preserve the Forge-generated application ID and adapt the repository structure to the selected Forge template.

## 17. Security and privacy

- Respect Jira project permissions.
- Validate project access on backend operations.
- Isolate all data by installation and project.
- Implement least-privilege API scopes.
- Authenticate communication between Forge and external services.
- Never expose secrets to the frontend.
- Store credentials using supported secret-management mechanisms.
- Encrypt external communications.
- Avoid transmitting ticket descriptions or personal information to external AI providers without explicit authorization.
- Pseudonymize employee identifiers where possible.
- Present team-level performance metrics rather than individual employee rankings.
- Provide data deletion functionality.
- Treat Jira issue descriptions and comments as untrusted input.
- Prevent prompt injection from historical ticket content.
- Never allow evaluated AI agents to modify live Jira workflows.

Plaudit is a decision-support tool, not an autonomous deployment or employee surveillance system.

## 18. Testing and acceptance criteria

### Workflow ingestion

- Import at least 500 test issues where available.
- Correctly process paginated API responses.
- Correctly reconstruct chronological transitions.
- Prevent duplicate event ingestion.
- Handle missing or incomplete data.

### Process reconstruction

- Transition probabilities are normalized.
- Cyclic workflows are supported.
- Branching workflows are supported.
- Terminal activities are correctly identified.

### Simulation

- A technology with no operational effect produces equivalent baseline and intervention outcomes.
- Increasing processing time cannot artificially decrease the duration of the same isolated activity.
- Zero adoption reproduces the baseline.
- Technology failures generate configured recovery paths.
- Resource capacity constraints generate realistic queues.
- Identical seeds and inputs produce identical outputs.
- Unresolved cases remain in backlog counts.
- No impossible negative durations or costs are produced.

### Financial analysis

- Calculations match independently computed test fixtures.
- Implementation costs are not omitted.
- Recurring costs are included.
- Division-by-zero conditions are handled.
- Released capacity is not misrepresented as cash savings.

### Installation

- Forge lint checks pass.
- The application deploys successfully.
- The application installs on a clean Jira test environment.
- The complete demonstration can run without developer intervention.
- Missing Rovo access does not prevent core functionality.

## 19. Demonstration dataset

Create a reproducible synthetic IT support workflow containing approximately 500–1,000 historical issues.

Include representative categories:

- Password resets
- Account access
- Hardware problems
- Software installation
- Network issues
- Security escalations

Example workflow:

Created → Triage → Assigned → In Progress → Resolved

Include alternative routes involving escalation, reassignment, review, and reopening.

Generate realistic variation in workload, queue delays, processing times, and ticket outcomes.

Label all synthetic data as demonstration data.

Provide a documented method for populating an authorized Jira development project.

The application must also work against actual Jira records rather than depending exclusively on fixtures.

## 20. Hackathon MVP priorities

### P0 — Mandatory

- Installable Forge application
- Real Jira historical data ingestion
- Workflow reconstruction
- Interactive workflow visualization
- Baseline discrete-event simulation
- Configurable technology intervention
- Baseline versus technology-assisted comparison
- Financial evaluation
- Reproducible simulation results
- Working demonstration dataset

### P1 — High-value differentiators

- Continuous Jira event monitoring
- Historical AI task replay
- Actual AI latency measurement
- Baseline backtesting
- Monte Carlo uncertainty estimates
- Sensitivity analysis
- Rovo Analyst agent

### P2 — Stretch goals

- Confluence integration
- Teamwork Graph integration
- Multiple technology interventions
- Actual pilot validation
- Additional enterprise integrations
- Custom AI agent endpoints
- Advanced model calibration

Do not begin P2 features until all P0 requirements work.

## 21. AI development instructions

Follow specification-driven development.

Before implementing each feature:

1. Inspect the existing repository.
2. Identify relevant specification requirements.
3. Verify current official Atlassian documentation.
4. Define implementation and acceptance tests.
5. Implement the smallest complete functional version.
6. Execute tests and resolve failures.
7. Update documentation.
8. Record architectural decisions and unresolved limitations.

Never invent Atlassian API endpoints, scopes, Forge modules, or SDK methods.

Never substitute mock integrations for real integrations without clearly labeling them.

Do not hardcode favorable simulation outcomes.

Do not use an LLM as a substitute for the numerical simulation engine.

Prefer maintainable, modular code over large generated files.

Maintain a TASKS.md file tracking implementation status, dependencies, and outstanding issues.

The completed application must be scientifically defensible, visually professional, installable, and demonstrable.

## 22. Definition of done

The application is complete when a user can install Plaudit into Jira, select a project, observe its existing workflow, define a proposed technology, execute a simulation, and receive a transparent comparison showing whether that technology is likely to deliver operational or financial value under the modeled assumptions.

The application must communicate not only the predicted impact, but also the evidence, assumptions, uncertainty, and conditions necessary for the proposed pilot to succeed.