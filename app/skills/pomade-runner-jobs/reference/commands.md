# The `pomade-runner` command

`pomade-runner check` and `pomade-runner projects` work on their own. Every other command needs
Runner's scheduler running and exits 1 when it is not; `pomade-runner --version` says whether it
is. A `<job>` is the job's id (`blog/pull`) or its name, any case.

| Command | What it does |
|---|---|
| `pomade-runner check [file…]` | checks the job files and `settings.yaml` — all, or the files given; one line per problem, `path:line: field — problem. Fix: …`; exit 0 valid, 1 problems, 2 no workspace or wrong arguments |
| `pomade-runner projects` | each project: `<id>  <name>  (<root>)  → Apps/pomade-runner/jobs/<folder>/`; needs Pomade running (exit 1 without) |
| `pomade-runner list` | every job: its kind, trigger in words, next run and last result |
| `pomade-runner run <job>` | runs a job now: a script, agent or git job runs (or queues behind its run going, as its `overlap` says); a service starts — one stopped by the user or failed too |
| `pomade-runner history [job]` | the latest 20 finished runs and service events, newest first, with their output log — of every job or one; first, each job the pause switch holds |
| `pomade-runner runs` | the runs going — running, queued and what each waits for — the switch, and what needs the user |
| `pomade-runner missed <job> <choice>` | settles a job's missed runs: `run-once`, `run-all`, `run-at <time>` (`23:00`, `tomorrow 9:00`, `+2h`) or `skip` |
| `pomade-runner enable <job>` · `pomade-runner disable <job>` | writes `enabled:` into the job's file; disabling a running service stops it. With the scheduler down, edit `enabled:` in the file instead |
| `pomade-runner services` | every service: its state, restarts and last crash |
| `pomade-runner stop <service>` | stops a service; it stays stopped until `run` |
| `pomade-runner restart <service>` | restarts a service with its job file as it is now |
| `pomade-runner pause [low\|all]` | holds the runs Runner starts by itself — of low-priority jobs, or all (the default) |
| `pomade-runner resume` | lets held runs go; the late ones follow their `missed` policy |
| `pomade-runner resume-job <job>` | lets hooks and chains fire a job the loop guard paused again |
| `pomade-runner sessions` | the keeper and its terminal sessions: each one's job, state and output log |
| `pomade-runner --version` | the version, and whether the scheduler is running |

`pause`, `resume`, `enable`, `disable`, `stop` and `resume-job` change what the user set: use them
only when asked.
