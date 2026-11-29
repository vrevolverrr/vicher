import type { AgentId, ModelOption, PermissionPolicy } from '@/agents/types';
import type { ModelChoice } from '@/chat/ChatDefaults';

export interface PickerHost {
  readonly agent: AgentId;
  models(agent: AgentId): Promise<ModelOption[]>;
  choice(agent: AgentId): ModelChoice;
  switchAgentAndChoose(agent: AgentId, choice: ModelChoice): Promise<void>;
  readonly permissionPolicy: PermissionPolicy;
  choosePermission(policy: PermissionPolicy): Promise<void>;
}
