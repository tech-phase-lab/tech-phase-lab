/** The operator's edit of a Shock Gauge edition (owner, Dec 10). The job itself lives in the service image:
 * services/resolute-api/shock-edit-cli.mjs (run it there as a Railway one-shot; usage in that file). This wrapper runs the same job from a
 * checkout with the same environment variables. */
import {main} from '../../services/resolute-api/shock-edit-cli.mjs';
main().then(r=>console.log(JSON.stringify({event:'RIZEL_SHOCK_OPERATOR_EDIT_RESULT',...r})),e=>{console.log(JSON.stringify({event:'RIZEL_SHOCK_OPERATOR_EDIT_RESULT',state:'failed',code:typeof e?.message==='string'&&/^[A-Z_]{3,40}$/.test(e.message)?e.message:'UNLISTED'}));process.exitCode=1;});
