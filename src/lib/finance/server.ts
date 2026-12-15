import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { serializeFinanceEvent, type FinanceAllocationType, type FinanceEventInput } from "./events";
import {
  DEFAULT_CURRENCY_EXPONENTS,
  moneyFromMinorUnits,
  serializeMoney,
  type CurrencyExponentConfig,
  type Money,
} from "./money";
import {
  FINANCE_RPC,
  FinanceRpcError,
  callFinanceRpc,
  financeBoolean,
  financeRecordEventResult,
  financeInputUuid,
  financeInteger,
  financePostEventResult,
  financeReason,
  financeUuid,
  financeVoid,
  financeWorkflowResult,
  type FinanceRpcClient,
  type FinanceRpcName,
  type FinancePostEventResult,
  type FinanceRecordEventResult,
  type FinanceWorkflowResult,
} from "./rpc";

export type FinanceAccountType =
  | "asset"
  | "liability"
  | "equity"
  | "revenue"
  | "contra_revenue"
  | "cost_of_revenue"
  | "operating_expense"
  | "other_income"
  | "other_expense";

export type FinanceNormalBalance = "debit" | "credit";
export type FinanceReviewDecision = "approve" | "reject";
export type FinancePeriodStatus = "closing" | "awaiting_approval" | "closed" | "open" | "reopened";
export type FinanceJournalEntryType = "manual" | "adjusting" | "accrual" | "deferral" | "opening" | "closing" | "correction";

export interface GrantFinanceRoleInput {
  readonly user_id: string;
  readonly role_key: string;
  readonly reason: string;
}

export interface SetFinanceRolePermissionInput {
  readonly role_key: string;
  readonly permission_key: string;
  readonly is_allowed: boolean;
  readonly reason: string;
}

export interface PrepareFinanceJournalInput {
  readonly transaction_date: string;
  readonly entry_type: FinanceJournalEntryType;
  readonly description: string | null;
  readonly reason: string;
  readonly correction_of_entry_id: string | null;
}

export interface AddFinanceJournalLineInput {
  readonly entry_id: string;
  readonly account_id: string;
  readonly currency: string;
  readonly debit: Money;
  readonly credit: Money;
  readonly line_description: string | null;
  readonly reason: string;
}

export interface RemoveFinanceJournalLineInput {
  readonly entry_id: string;
  readonly line_id: string;
  readonly reason: string;
}

export interface FinanceJournalInput {
  readonly entry_id: string;
  readonly reason: string;
}

export interface ReviewFinanceJournalInput extends FinanceJournalInput {
  readonly decision: FinanceReviewDecision;
}

export interface PostFinanceJournalInput extends FinanceJournalInput {
  readonly posting_date: string;
}

export interface ReverseFinanceJournalInput extends FinanceJournalInput {
  readonly reversal_date: string;
}

export interface PostFinanceEventInput {
  readonly event_id: string;
  readonly posting_date: string;
}

export interface CreateFinanceAccountInput {
  readonly account_number: string;
  readonly name: string;
  readonly account_type: FinanceAccountType;
  readonly normal_balance: FinanceNormalBalance;
  readonly parent_account_id: string | null;
  readonly reporting_category: string | null;
  readonly reason: string;
}

export interface ChangeFinanceAccountInput extends CreateFinanceAccountInput {
  readonly account_id: string;
  readonly is_active: boolean;
}

export interface ReviewFinanceAccountInput {
  readonly account_id: string;
  readonly decision: FinanceReviewDecision;
  readonly reason: string;
}

export interface CreateFinanceMappingInput {
  readonly policy_version: string;
  readonly event_type: string;
  readonly allocation_type: FinanceAllocationType;
  readonly mapping_version: number;
  readonly debit_account_id: string;
  readonly credit_account_id: string;
  readonly effective_from: string;
  readonly effective_to: string | null;
  readonly compensation_rule_version: string | null;
  readonly rule_basis: string;
  readonly reason: string;
}

export interface ReviewFinanceMappingInput {
  readonly mapping_id: string;
  readonly decision: FinanceReviewDecision;
  readonly reason: string;
}

export interface SupersedeFinanceMappingInput {
  readonly old_mapping_id: string;
  readonly new_mapping_id: string;
  readonly effective_at: string;
  readonly reason: string;
}

export interface SetFinanceFiscalSettingsInput {
  readonly start_month: number;
  readonly start_day: number;
  readonly reporting_currency: string;
  readonly reason: string;
}

export interface CreateFinancePeriodInput {
  readonly start: string;
  readonly end: string;
  readonly reason: string;
}

export interface SetFinancePeriodStatusInput {
  readonly period_id: string;
  readonly status: FinancePeriodStatus;
  readonly reason: string;
}

export interface FinanceSessionApi {
  grantFinanceRole(input: GrantFinanceRoleInput): Promise<string>;
  revokeFinanceRole(input: GrantFinanceRoleInput): Promise<string>;
  setFinanceRolePermission(input: SetFinanceRolePermissionInput): Promise<boolean>;
  createFinanceAccount(input: CreateFinanceAccountInput): Promise<string>;
  changeFinanceAccount(input: ChangeFinanceAccountInput): Promise<number>;
  reviewFinanceAccount(input: ReviewFinanceAccountInput): Promise<number>;
  createFinanceMapping(input: CreateFinanceMappingInput): Promise<string>;
  reviewFinanceMapping(input: ReviewFinanceMappingInput): Promise<string>;
  supersedeFinanceMapping(input: SupersedeFinanceMappingInput): Promise<string>;
  setFinanceFiscalSettings(input: SetFinanceFiscalSettingsInput): Promise<void>;
  createFinancePeriod(input: CreateFinancePeriodInput): Promise<string>;
  setFinancePeriodStatus(input: SetFinancePeriodStatusInput): Promise<string>;
  prepareFinanceJournal(input: PrepareFinanceJournalInput): Promise<string>;
  addFinanceJournalLine(input: AddFinanceJournalLineInput): Promise<string>;
  removeFinanceJournalLine(input: RemoveFinanceJournalLineInput): Promise<void>;
  reviseFinanceJournal(input: FinanceJournalInput): Promise<number>;
  submitFinanceJournal(input: FinanceJournalInput): Promise<FinanceWorkflowResult>;
  reviewFinanceJournal(input: ReviewFinanceJournalInput): Promise<FinanceWorkflowResult>;
  postFinanceJournal(input: PostFinanceJournalInput): Promise<FinanceWorkflowResult>;
  reverseFinanceJournal(input: ReverseFinanceJournalInput): Promise<string>;
  postFinanceEvent(input: PostFinanceEventInput): Promise<FinancePostEventResult>;
}

export interface FinanceServiceApi {
  recordFinancialEvent(
    event: FinanceEventInput,
    config?: CurrencyExponentConfig,
  ): Promise<FinanceRecordEventResult>;
}

type RpcArguments = Readonly<Record<string, unknown>>;
type ResultParser<T> = (value: unknown, functionName: FinanceRpcName) => T;

function financeTimestampInput(value: string, functionName: FinanceRpcName): string {
  const match = typeof value === "string"
    ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(Z|[+-](\d{2}):(\d{2}))(?![\s\S])/.exec(value)
    : null;
  if (!match || !Number.isFinite(Date.parse(value))) {
    throw new FinanceRpcError("invalid_request", "A valid ISO timestamp with an explicit offset is required.", functionName);
  }
  const date = new Date(0);
  date.setUTCFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  date.setUTCHours(Number(match[4]), Number(match[5]), Number(match[6]), 0);
  if (
    date.getUTCFullYear() !== Number(match[1]) || date.getUTCMonth() !== Number(match[2]) - 1 ||
    date.getUTCDate() !== Number(match[3]) || Number(match[4]) > 23 || Number(match[5]) > 59 ||
    Number(match[6]) > 59 || (match[7] !== "Z" && (Number(match[8]) > 23 || Number(match[9]) > 59))
  ) {
    throw new FinanceRpcError("invalid_request", "A valid ISO timestamp with an explicit offset is required.", functionName);
  }
  return value;
}

function financeDateInput(value: string, functionName: FinanceRpcName): string {
  const match = typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})(?![\s\S])/.exec(value) : null;
  if (!match) throw new FinanceRpcError("invalid_request", "A valid ISO calendar date is required.", functionName);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new FinanceRpcError("invalid_request", "A valid ISO calendar date is required.", functionName);
  }
  return value;
}

/** Build the user-operation boundary around an injected signed-in RPC client.
 * Production construction below uses only createClient(), never the admin client.
 */
export function createFinanceSessionApi(
  createSessionClient: () => Promise<FinanceRpcClient>,
  currencyExponents: CurrencyExponentConfig = DEFAULT_CURRENCY_EXPONENTS,
): FinanceSessionApi {
  async function invoke<T>(
    functionName: FinanceRpcName,
    args: RpcArguments,
    parse: ResultParser<T>,
  ): Promise<T> {
    let client: FinanceRpcClient;
    try {
      client = await createSessionClient();
    } catch {
      throw new FinanceRpcError("transport", "Signed-in finance database client is unavailable.", functionName);
    }
    const result = await callFinanceRpc(client, functionName, args);
    return parse(result, functionName);
  }

  const uuidResult: ResultParser<string> = financeUuid;
  const integerResult: ResultParser<number> = (value, functionName) => {
    const result = financeInteger(value, functionName);
    if (result < 1) {
      throw new FinanceRpcError("invalid_response", "Finance database returned an invalid version.", functionName);
    }
    return result;
  };
  const voidResult: ResultParser<void> = financeVoid;
  const booleanResult: ResultParser<boolean> = financeBoolean;

  return {
    grantFinanceRole(input) {
      const functionName = FINANCE_RPC.grantRole;
      return invoke(functionName, {
        p_user_id: financeInputUuid(input.user_id, functionName),
        p_role_key: input.role_key,
        p_reason: financeReason(input.reason, functionName),
      }, uuidResult);
    },
    revokeFinanceRole(input) {
      const functionName = FINANCE_RPC.revokeRole;
      return invoke(functionName, {
        p_user_id: financeInputUuid(input.user_id, functionName),
        p_role_key: input.role_key,
        p_reason: financeReason(input.reason, functionName),
      }, uuidResult);
    },
    setFinanceRolePermission(input) {
      const functionName = FINANCE_RPC.setRolePermission;
      return invoke(functionName, {
        p_role_key: input.role_key,
        p_permission_key: input.permission_key,
        p_is_allowed: input.is_allowed,
        p_reason: financeReason(input.reason, functionName),
      }, booleanResult);
    },
    createFinanceAccount(input) {
      const functionName = FINANCE_RPC.createAccount;
      return invoke(functionName, {
        p_account_number: input.account_number,
        p_name: input.name,
        p_account_type: input.account_type,
        p_normal_balance: input.normal_balance,
        p_parent_account_id: financeInputUuid(input.parent_account_id, functionName),
        p_reporting_category: input.reporting_category,
        p_reason: financeReason(input.reason, functionName),
      }, uuidResult);
    },
    changeFinanceAccount(input) {
      const functionName = FINANCE_RPC.changeAccount;
      return invoke(functionName, {
        p_account_id: financeInputUuid(input.account_id, functionName),
        p_account_number: input.account_number,
        p_name: input.name,
        p_account_type: input.account_type,
        p_normal_balance: input.normal_balance,
        p_parent_account_id: financeInputUuid(input.parent_account_id, functionName),
        p_reporting_category: input.reporting_category,
        p_is_active: input.is_active,
        p_reason: financeReason(input.reason, functionName),
      }, integerResult);
    },
    reviewFinanceAccount(input) {
      const functionName = FINANCE_RPC.reviewAccount;
      return invoke(functionName, {
        p_account_id: financeInputUuid(input.account_id, functionName),
        p_decision: input.decision,
        p_reason: financeReason(input.reason, functionName),
      }, integerResult);
    },
    createFinanceMapping(input) {
      const functionName = FINANCE_RPC.createMapping;
      if (!Number.isSafeInteger(input.mapping_version) || input.mapping_version < 1) {
        throw new FinanceRpcError("invalid_request", "Mapping version must be a positive integer.", functionName);
      }
      return invoke(functionName, {
        p_policy_version: input.policy_version,
        p_event_type: input.event_type,
        p_allocation_type: input.allocation_type,
        p_mapping_version: input.mapping_version,
        p_debit_account_id: financeInputUuid(input.debit_account_id, functionName),
        p_credit_account_id: financeInputUuid(input.credit_account_id, functionName),
        p_effective_from: input.effective_from,
        p_effective_to: input.effective_to,
        p_compensation_rule_version: input.compensation_rule_version,
        p_rule_basis: input.rule_basis,
        p_reason: financeReason(input.reason, functionName),
      }, uuidResult);
    },
    reviewFinanceMapping(input) {
      const functionName = FINANCE_RPC.reviewMapping;
      return invoke(functionName, {
        p_mapping_id: financeInputUuid(input.mapping_id, functionName),
        p_decision: input.decision,
        p_reason: financeReason(input.reason, functionName),
      }, uuidResult);
    },
    supersedeFinanceMapping(input) {
      const functionName = FINANCE_RPC.supersedeMapping;
      return invoke(functionName, {
        p_old_mapping_id: financeInputUuid(input.old_mapping_id, functionName),
        p_new_mapping_id: financeInputUuid(input.new_mapping_id, functionName),
        p_effective_at: financeTimestampInput(input.effective_at, functionName),
        p_reason: financeReason(input.reason, functionName),
      }, uuidResult);
    },
    setFinanceFiscalSettings(input) {
      const functionName = FINANCE_RPC.setFiscalSettings;
      if (
        !Number.isInteger(input.start_month) || input.start_month < 1 || input.start_month > 12 ||
        !Number.isInteger(input.start_day) || input.start_day < 1 || input.start_day > 31
      ) {
        throw new FinanceRpcError("invalid_request", "Fiscal year start date is invalid.", functionName);
      }
      if (!/^[A-Za-z]{3}(?![\s\S])/.test(input.reporting_currency)) {
        throw new FinanceRpcError("invalid_request", "Reporting currency must be a three-letter code.", functionName);
      }
      return invoke(functionName, {
        p_start_month: input.start_month,
        p_start_day: input.start_day,
        p_reporting_currency: input.reporting_currency.toUpperCase(),
        p_reason: financeReason(input.reason, functionName),
      }, voidResult);
    },
    createFinancePeriod(input) {
      const functionName = FINANCE_RPC.createPeriod;
      return invoke(functionName, {
        p_start: input.start,
        p_end: input.end,
        p_reason: financeReason(input.reason, functionName),
      }, uuidResult);
    },
    setFinancePeriodStatus(input) {
      const functionName = FINANCE_RPC.setPeriodStatus;
      return invoke(functionName, {
        p_period_id: financeInputUuid(input.period_id, functionName),
        p_status: input.status,
        p_reason: financeReason(input.reason, functionName),
      }, uuidResult);
    },
    prepareFinanceJournal(input) {
      const functionName = FINANCE_RPC.prepareJournal;
      return invoke(functionName, {
        p_transaction_date: input.transaction_date,
        p_entry_type: input.entry_type,
        p_description: input.description,
        p_reason: financeReason(input.reason, functionName),
        p_correction_of_entry_id: financeInputUuid(input.correction_of_entry_id, functionName),
      }, uuidResult);
    },
    addFinanceJournalLine(input) {
      const functionName = FINANCE_RPC.addJournalLine;
      const currency = moneyFromMinorUnits(input.currency, BigInt(0), currencyExponents).currency;
      const debit = serializeMoney(input.debit, currencyExponents);
      const credit = serializeMoney(input.credit, currencyExponents);
      if (debit.currency !== currency || credit.currency !== currency) {
        throw new FinanceRpcError("invalid_request", "Journal line amounts must use the declared currency.", functionName);
      }
      if (
        input.debit.minorUnits < BigInt(0) || input.credit.minorUnits < BigInt(0) ||
        !((input.debit.minorUnits > BigInt(0) && input.credit.minorUnits === BigInt(0)) ||
          (input.credit.minorUnits > BigInt(0) && input.debit.minorUnits === BigInt(0)))
      ) {
        throw new FinanceRpcError("invalid_request", "A journal line must contain one positive debit or credit.", functionName);
      }
      return invoke(functionName, {
        p_entry_id: financeInputUuid(input.entry_id, functionName),
        p_account_id: financeInputUuid(input.account_id, functionName),
        p_currency: currency,
        p_debit_minor: debit.minorUnits,
        p_credit_minor: credit.minorUnits,
        p_line_description: input.line_description,
        p_reason: financeReason(input.reason, functionName),
      }, uuidResult);
    },
    removeFinanceJournalLine(input) {
      const functionName = FINANCE_RPC.removeJournalLine;
      return invoke(functionName, {
        p_entry_id: financeInputUuid(input.entry_id, functionName),
        p_line_id: financeInputUuid(input.line_id, functionName),
        p_reason: financeReason(input.reason, functionName),
      }, voidResult);
    },
    reviseFinanceJournal(input) {
      const functionName = FINANCE_RPC.reviseJournal;
      return invoke(functionName, {
        p_entry_id: financeInputUuid(input.entry_id, functionName),
        p_reason: financeReason(input.reason, functionName),
      }, integerResult);
    },
    submitFinanceJournal(input) {
      const functionName = FINANCE_RPC.submitJournal;
      return invoke(functionName, {
        p_entry_id: financeInputUuid(input.entry_id, functionName),
        p_reason: financeReason(input.reason, functionName),
      }, (result, name) => financeWorkflowResult(result, name, ["submitted"]));
    },
    reviewFinanceJournal(input) {
      const functionName = FINANCE_RPC.reviewJournal;
      return invoke(functionName, {
        p_entry_id: financeInputUuid(input.entry_id, functionName),
        p_decision: input.decision,
        p_reason: financeReason(input.reason, functionName),
      }, (result, name) => financeWorkflowResult(result, name, ["approved", "rejected"]));
    },
    postFinanceJournal(input) {
      const functionName = FINANCE_RPC.postJournal;
      return invoke(functionName, {
        p_entry_id: financeInputUuid(input.entry_id, functionName),
        p_posting_date: input.posting_date,
        p_reason: financeReason(input.reason, functionName),
      }, (result, name) => financeWorkflowResult(result, name, ["posted"]));
    },
    reverseFinanceJournal(input) {
      const functionName = FINANCE_RPC.reverseEntry;
      return invoke(functionName, {
        p_entry_id: financeInputUuid(input.entry_id, functionName),
        p_reversal_date: input.reversal_date,
        p_reason: financeReason(input.reason, functionName),
      }, uuidResult);
    },
    postFinanceEvent(input) {
      const functionName = FINANCE_RPC.postEvent;
      return invoke(functionName, {
        p_event_id: financeInputUuid(input.event_id, functionName),
        p_posting_date: financeDateInput(input.posting_date, functionName),
      }, (result) => financePostEventResult(result));
    },
  };
}

/** The ingestion boundary requires the service role because the SQL grant is
 * service-only. It is deliberately separate from the signed-in user API above.
 */
export function createFinanceServiceApi(
  createServiceClient: () => FinanceRpcClient,
): FinanceServiceApi {
  return {
    async recordFinancialEvent(event, config = DEFAULT_CURRENCY_EXPONENTS) {
      const p_event = serializeFinanceEvent(event, config);
      let client: FinanceRpcClient;
      try {
        client = createServiceClient();
      } catch {
        throw new FinanceRpcError("transport", "Finance ingestion service client is unavailable.", FINANCE_RPC.recordEvent);
      }
      const result = await callFinanceRpc(client, FINANCE_RPC.recordEvent, { p_event });
      return financeRecordEventResult(result);
    },
  };
}

const productionApi = createFinanceSessionApi(async () => {
  const client = await createClient();
  return client as unknown as FinanceRpcClient;
});
const productionServiceApi = createFinanceServiceApi(() => createAdminClient() as unknown as FinanceRpcClient);

export const createFinanceAccount = productionApi.createFinanceAccount;
export const changeFinanceAccount = productionApi.changeFinanceAccount;
export const reviewFinanceAccount = productionApi.reviewFinanceAccount;
export const grantFinanceRole = productionApi.grantFinanceRole;
export const revokeFinanceRole = productionApi.revokeFinanceRole;
export const setFinanceRolePermission = productionApi.setFinanceRolePermission;
export const createFinanceMapping = productionApi.createFinanceMapping;
export const reviewFinanceMapping = productionApi.reviewFinanceMapping;
export const supersedeFinanceMapping = productionApi.supersedeFinanceMapping;
export const setFinanceFiscalSettings = productionApi.setFinanceFiscalSettings;
export const createFinancePeriod = productionApi.createFinancePeriod;
export const setFinancePeriodStatus = productionApi.setFinancePeriodStatus;
export const prepareFinanceJournal = productionApi.prepareFinanceJournal;
export const addFinanceJournalLine = productionApi.addFinanceJournalLine;
export const removeFinanceJournalLine = productionApi.removeFinanceJournalLine;
export const reviseFinanceJournal = productionApi.reviseFinanceJournal;
export const submitFinanceJournal = productionApi.submitFinanceJournal;
export const reviewFinanceJournal = productionApi.reviewFinanceJournal;
export const postFinanceJournal = productionApi.postFinanceJournal;
export const reverseFinanceJournal = productionApi.reverseFinanceJournal;
export const postFinanceEvent = productionApi.postFinanceEvent;
export const recordFinancialEvent = productionServiceApi.recordFinancialEvent;
