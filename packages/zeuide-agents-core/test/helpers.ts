import {
  ChangeLog,
  RecordingFileSystem,
  CheckpointManager,
  MemoryLogger,
  type Approver,
  type PermissionPolicy,
  type ToolContext,
} from '../src/index.js';
import {
  InMemoryFileSystem,
  MockCommandRunner,
  MockContextRetriever,
  AutoApprove,
} from '../src/mocks.js';

export interface Harness {
  fs: InMemoryFileSystem;
  recordingFs: RecordingFileSystem;
  log: ChangeLog;
  checkpoints: CheckpointManager;
  commands: MockCommandRunner;
  retriever: MockContextRetriever;
  ctx: ToolContext;
}

export interface HarnessOpts {
  seed?: Record<string, string>;
  approver?: Approver;
  policy: PermissionPolicy;
  commands?: MockCommandRunner;
  retriever?: MockContextRetriever;
}

/** Build a wired ToolContext over in-memory ports for direct tool tests. */
export function makeHarness(opts: HarnessOpts): Harness {
  const fs = new InMemoryFileSystem(opts.seed);
  const log = new ChangeLog();
  const recordingFs = new RecordingFileSystem(fs, log);
  const checkpoints = new CheckpointManager(fs, log);
  const commands = opts.commands ?? new MockCommandRunner();
  const retriever = opts.retriever ?? new MockContextRetriever();
  const approver = opts.approver ?? new AutoApprove();
  const ctx: ToolContext = {
    fs: recordingFs,
    commands,
    retriever,
    approver,
    logger: new MemoryLogger(),
    policy: opts.policy,
    checkpoints,
  };
  return { fs, recordingFs, log, checkpoints, commands, retriever, ctx };
}
