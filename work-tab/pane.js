const ticket=location.hash.slice(1);
if(/^[0-9a-f-]{36}$/i.test(ticket))document.title='GemmaWorkTab-'+ticket;
