/** Privileged break-glass recovery. Run only from a trusted deployment shell. */
import crypto from 'node:crypto';
let prisma: any;
async function main(){
 const args=process.argv.slice(2),value=(flag:string)=>{const i=args.indexOf(flag);return i>=0?args[i+1]:undefined;};
 const userId=value('--user-id'),operator=value('--operator'),reason=value('--reason');
 if(!userId||!operator?.trim()||!reason?.trim())throw Error('Required: --user-id ID --operator NAME --reason REFERENCE. Default is dry run; add --execute to reset.');
 if(!process.env.DATABASE_URL) throw Error('An explicit DATABASE_URL is required.');
 process.env.NODE_ENV ||= 'production';
 ({prisma}=await import('../server/db'));
 const user=await prisma.user.findUnique({where:{id:userId},select:{id:true,isActive:true}});if(!user?.isActive)throw Error('Active user not found.');
 if(!args.includes('--execute')){console.log(JSON.stringify({mode:'DRY_RUN',userId,action:'RESET_MFA',existingDataPreserved:true}));return;}
 await prisma.$transaction(async (tx: any)=>{
  const credential=await tx.mfaCredential.findUnique({where:{userId}});if(!credential)throw Error('No authenticator exists for this user.');
  await tx.mfaCredential.update({where:{userId},data:{version:{increment:1},enabledAt:null,encryptedSecret:'',recoveryHashes:'[]',lastCounter:-1n,enrollmentExpiresAt:null}});
  await tx.mfaChallenge.deleteMany({where:{userId}});
  await tx.auditLog.create({data:{ actorId: operator, code:'AUD-MFA-RESET-'+crypto.randomUUID(),entity:'User',entityId:userId,action:'MFA_OPERATOR_RESET',details:JSON.stringify({operator,reason,sessionsRevoked:true})}});
 });console.log('MFA reset recorded. Existing sessions are invalid; required roles must enroll again at sign-in.');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>prisma?.$disconnect());
