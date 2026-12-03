/* A marker is emitted only for Node's real named assertion-failure event. */
module.exports=async function*(events){
 for await(const event of events){
  const data=event.data,error=data?.details?.error;
  if(event.type==='test:fail'&&error?.failureType==='testCodeFailure'&&error?.cause?.code==='ERR_ASSERTION')
   yield 'VF_MUTATION_ASSERTION '+JSON.stringify({name:data.name,file:data.file,line:data.line,code:error.cause.code,message:error.message})+'\n';
 }
};
