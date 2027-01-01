// A panel selection is scoped to one desktop ask; inherited or malformed values
// must not silently attach a new request to an old browser session.
export function applyPanelRequest(request,env=process.env){
 delete env.GEMMA_WORKTAB_TICKET;
 const value=request?.workTabTicket;
 if(request?.method==='ask'&&typeof value==='string'&&value.length===36&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))env.GEMMA_WORKTAB_TICKET=value;
}
