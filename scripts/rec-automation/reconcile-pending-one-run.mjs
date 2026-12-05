// Clôture du seul reçu gha-47351903544-deploy, sans nouveau déploiement.
import {main} from './reconcile-pending-deploy.mjs';
import {RECOVERY_V6} from './inspect-pending-deploy.mjs';
import {Refusal} from './validation.mjs';

main(RECOVERY_V6,RECOVERY_V6.version).catch(error=>{
  console.error('REC_RECONCILE_STOP '+(error instanceof Refusal?error.code:'RECONCILIATION_FAILED'));
  process.exitCode=1;
});
