import { GoogleGenAI, Type, type FunctionDeclaration } from '@google/genai';
import type { TaskRecord, TaskStep } from '../../../shared/types/index.ts';
import { PRELOADED_FUNCTIONS } from '../../../shared/constants/minecraft.ts';
import { functionRegistry, type BotRuntimeContext } from '../bot/functionRegistry.ts';
import { eventBus } from '../events/eventBus.ts';
import { logger } from '../utils/logger.ts';
import { pluginManager } from '../plugins/pluginManager.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function buildFunctionDeclarations(): FunctionDeclaration[] {
  const typeMap = {
    string: Type.STRING,
    number: Type.NUMBER,
    boolean: Type.BOOLEAN,
  };

  return PRELOADED_FUNCTIONS.map((fn) => {
    const properties: Record<string, { type: Type; description: string }> = {};
    const required: string[] = [];
    for (const p of fn.params) {
      properties[p.name] = {
        type: typeMap[p.type],
        description: `${p.name} (${p.type})${p.defaultValue !== undefined ? `, default=${String(p.defaultValue)}` : ''}`,
      };
      if (p.required) required.push(p.name);
    }

    const declaration: FunctionDeclaration = {
      name: fn.name,
      description: `[${fn.category}] ${fn.description}`,
    };

    if (Object.keys(properties).length > 0) {
      declaration.parameters = {
        type: Type.OBJECT,
        properties,
        required: required.length > 0 ? required : undefined,
      };
    }

    return declaration;
  });
}

export class AICommandEngine {
  private tasks: TaskRecord[] = [];
  private activeTaskId: string | null = null;
  private paused = false;
  private cancelledTasks = new Set<string>();
  private seq = 0;

  listTasks(): TaskRecord[] {
    return this.tasks.slice(-50).reverse();
  }

  getActiveTask(): TaskRecord | null {
    return this.tasks.find((t) => t.id === this.activeTaskId) ?? null;
  }

  isPaused(): boolean {
    return this.paused;
  }

  pause(): void {
    this.paused = true;
    const active = this.getActiveTask();
    if (active && active.status === 'running') {
      active.status = 'paused';
      active.updatedAt = Date.now();
      this.emitTask(active);
    }
    logger.info('TaskEngine', 'Task execution paused');
  }

  resume(): void {
    this.paused = false;
    const active = this.getActiveTask();
    if (active && active.status === 'paused') {
      active.status = 'running';
      active.updatedAt = Date.now();
      this.emitTask(active);
    }
    logger.info('TaskEngine', 'Task execution resumed');
  }

  cancelTask(taskId: string, ctx: BotRuntimeContext): TaskRecord | null {
    this.cancelledTasks.add(taskId);
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return null;

    if (task.status === 'running' || task.status === 'paused' || task.status === 'queued') {
      task.status = 'cancelled';
      task.updatedAt = Date.now();
      for (const s of task.steps) {
        if (s.status === 'pending' || s.status === 'running') {
          s.status = 'cancelled';
        }
      }
      ctx.mining.cancel();
      ctx.building.cancel();
      ctx.gatherManager?.stop();
      ctx.fishing.stop();
      ctx.pathfinder.stop();
      if (this.activeTaskId === taskId) this.activeTaskId = null;
      this.emitTask(task);
      logger.warn('TaskEngine', `Task cancelled: ${task.title}`);
    }
    return task;
  }

  async planAndExecuteNaturalLanguage(
    prompt: string,
    ctx: BotRuntimeContext,
    source: TaskRecord['source'] = 'ai'
  ): Promise<{ task: TaskRecord; assistantReply: string }> {
    if (!pluginManager.isEnabled('ai-task-planner')) {
      throw new Error('Plugin "Natural-Language AI Planner" is disabled');
    }

    const ai = getGeminiClient();
    const bot = ctx.getBot();
    const pos = bot?.entity?.position;
    const invItems = bot
      ? bot.inventory
          .items()
          .slice(0, 18)
          .map((i) => `${i.name}x${i.count}`)
          .join(', ')
      : 'not connected';
    const nearbyEnts = bot
      ? ctx.entities
          .getNearbyEntities(bot, 32)
          .slice(0, 10)
          .map((e) => `${e.name}#${e.id}(${e.category},${e.distance}m)`)
          .join(', ')
      : 'none';

    const stateSummary = bot?.entity
      ? `Connected as ${bot.username} on MC ${bot.version}. Position: (${pos!.x.toFixed(1)}, ${pos!.y.toFixed(1)}, ${pos!.z.toFixed(1)}). Health: ${bot.health}/20, Food: ${bot.food}/20. Inventory: [${invItems || 'empty'}]. Nearby entities: [${nearbyEnts || 'none'}].`
      : 'Bot is currently DISCONNECTED from any Minecraft server.';

    const systemInstruction = [
      'You are MINEAI Task Planner, an autonomous Minecraft Java bot controller.',
      'Convert the operator instruction into one or more validated function calls from the provided tool registry.',
      'Rules:',
      '1. NEVER invent coordinates or pretend actions succeeded. Only invoke tools from the provided declarations.',
      '2. If the bot is disconnected, explain clearly that the operator must connect to a Minecraft server first instead of calling movement/world tools.',
      '3. For multi-step goals (e.g., "Equip armor and defend me", "Find diamonds and mine 4"), emit the ordered sequence of function calls.',
      `4. Available blueprint IDs: ${ctx.building.listBlueprints().map((b) => b.id).join(', ')}. Use gatherBuildMaterials before buildStructure when materials are missing.`,
      `5. Saved base/landmark locations: ${ctx.savedLocations?.listLocations().map((l) => `${l.name}(${l.x},${l.y},${l.z})`).join(', ') || 'none'}. Use saveLocation / gotoSavedLocation / listSavedLocations when asked about bases.`,
      `Current live bot state: ${stateSummary}`,
    ].join('\n');

    logger.info('AIPlanner', `Planning command: "${prompt}"`);

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: buildFunctionDeclarations() }],
      },
    });

    const calls = response.functionCalls ?? [];
    const validatedSteps: TaskStep[] = [];

    for (const call of calls) {
      if (!call.name || !functionRegistry.has(call.name)) {
        logger.warn('AIPlanner', `Rejected unvalidated tool call: ${String(call.name)}`);
        continue;
      }
      validatedSteps.push({
        id: `step-${++this.seq}`,
        functionName: call.name,
        args: (call.args as Record<string, unknown>) ?? {},
        status: 'pending',
      });
    }

    const task: TaskRecord = {
      id: `task-${Date.now()}-${++this.seq}`,
      source,
      title: prompt.length > 72 ? `${prompt.slice(0, 69)}...` : prompt,
      prompt,
      status: validatedSteps.length > 0 ? 'queued' : 'completed',
      progress: validatedSteps.length > 0 ? 0 : 100,
      currentStepIndex: 0,
      steps: validatedSteps,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    this.tasks.push(task);
    this.emitTask(task);

    if (validatedSteps.length === 0) {
      const textReply =
        response.text?.trim() ||
        'No executable bot actions were planned. Ensure the bot is connected and specify a concrete Minecraft task.';
      logger.info('AIPlanner', textReply);
      return { task, assistantReply: textReply };
    }

    // Run planned steps sequentially and honestly report real execution outcome
    const executedTask = await this.executeTask(task, ctx);
    const failedStep = executedTask.steps.find((s) => s.status === 'failed');

    let assistantReply: string;
    if (executedTask.status === 'completed') {
      const summaries = executedTask.steps.map((s) => `${s.functionName}: ${s.resultSummary || 'OK'}`).join(' | ');
      assistantReply = `Completed ${executedTask.steps.length} step(s). ${summaries}`;
    } else if (executedTask.status === 'cancelled') {
      assistantReply = `Task was cancelled during execution.`;
    } else {
      assistantReply = `Task failed at ${failedStep?.functionName ?? 'execution'}: ${failedStep?.error || executedTask.error || 'Unknown error'}`;
    }

    return { task: executedTask, assistantReply };
  }

  async runSingleFunctionTask(
    source: TaskRecord['source'],
    title: string,
    functionName: string,
    args: Record<string, unknown>,
    ctx: BotRuntimeContext
  ): Promise<TaskRecord> {
    const task: TaskRecord = {
      id: `task-${Date.now()}-${++this.seq}`,
      source,
      title,
      status: 'queued',
      progress: 0,
      currentStepIndex: 0,
      steps: [
        {
          id: `step-${++this.seq}`,
          functionName,
          args,
          status: 'pending',
        },
      ],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.tasks.push(task);
    this.emitTask(task);
    return this.executeTask(task, ctx);
  }

  private async executeTask(task: TaskRecord, ctx: BotRuntimeContext): Promise<TaskRecord> {
    this.activeTaskId = task.id;
    task.status = 'running';
    task.updatedAt = Date.now();
    this.emitTask(task);

    for (let i = 0; i < task.steps.length; i++) {
      // Handle pause wait loop
      while (this.paused && !this.cancelledTasks.has(task.id)) {
        await new Promise((r) => setTimeout(r, 200));
      }

      if (this.cancelledTasks.has(task.id)) {
        task.status = 'cancelled';
        task.updatedAt = Date.now();
        this.emitTask(task);
        this.activeTaskId = null;
        return task;
      }

      const step = task.steps[i];
      task.currentStepIndex = i;
      step.status = 'running';
      task.updatedAt = Date.now();
      this.emitTask(task);

      logger.info('TaskEngine', `Executing ${step.functionName}(${JSON.stringify(step.args)})`);
      const res = await functionRegistry.execute(step.functionName, step.args, ctx);

      if (!res.success) {
        step.status = 'failed';
        step.error = res.error || 'Execution failed';
        task.status = 'failed';
        task.error = step.error;
        task.updatedAt = Date.now();
        logger.error('TaskEngine', `${step.functionName} failed: ${step.error}`);
        this.emitTask(task);
        this.activeTaskId = null;
        return task;
      }

      step.status = 'completed';
      step.resultSummary =
        res.data !== undefined ? JSON.stringify(res.data).slice(0, 180) : 'Completed';
      task.progress = Math.round(((i + 1) / task.steps.length) * 100);
      task.updatedAt = Date.now();
      this.emitTask(task);
    }

    task.status = 'completed';
    task.progress = 100;
    task.updatedAt = Date.now();
    this.emitTask(task);
    this.activeTaskId = null;
    logger.info('TaskEngine', `Task completed: ${task.title}`);
    return task;
  }

  private emitTask(task: TaskRecord): void {
    eventBus.emitWs({ type: 'task_update', payload: { ...task, steps: task.steps.map((s) => ({ ...s })) } });
  }
}

export const aiCommandEngine = new AICommandEngine();
