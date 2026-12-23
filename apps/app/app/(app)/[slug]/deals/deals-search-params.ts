import { DealStage } from "@crm/db/enums";
import { createListSearchParams } from "@/components/data-table/list-search-params";
import { DEAL_STAGE_OPTIONS } from "@/lib/deal-stage";

export const dealsSearchParams = createListSearchParams({
	defaultSort: "createdAt",
	defaultDir: "desc",
	tabId: "status",
	facetIds: ["client", "owner", "stage", "closing"] as const,
	facetDefaults: {
		stage: DEAL_STAGE_OPTIONS.map((option) => option.value).filter(
			(stage) => stage !== DealStage.UNQUALIFIED_TO_BUY,
		),
	},
});
