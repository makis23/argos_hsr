// apps/server/src/modules/dev-tools/feed-data-tool/transformer-executor/register-evaluators.ts
//
// Condition evaluators register themselves as a side effect of being imported.
// Collecting those imports here means a test can register them without pulling
// in transformer-executor.service.ts, which imports argosPool — the reason no
// evaluator had ever been unit tested.

import './condition-evaluators/text.evaluator';
import './condition-evaluators/empty.evaluator';
import './condition-evaluators/numeric.evaluator';
import './condition-evaluators/gtin.evaluator';
import './condition-evaluators/date.evaluator';
