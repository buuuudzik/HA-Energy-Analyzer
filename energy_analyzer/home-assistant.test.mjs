import test from "node:test";
import assert from "node:assert/strict";
import {createHomeAssistant} from "./home-assistant.mjs";

test("recorder waits for authentication on a new socket after a dropped read",async()=>{
  const sockets=[];
  class Socket extends EventTarget {
    readyState=1;
    constructor(){super(); sockets.push(this); queueMicrotask(()=>this.reply({type:"auth_required"}));}
    reply(msg){this.dispatchEvent(new MessageEvent("message",{data:JSON.stringify(msg)}));}
    send(data){
      const {id,type}=JSON.parse(data);
      if(type==="auth")this.reply({type:"auth_ok"});
      else if(type==="get_config")this.reply({type:"result",id,success:true,result:{}});
      else if(sockets.length===1)this.close();
      else this.reply({type:"result",id,success:true,result:"restored"});
    }
    close(){this.readyState=3;this.dispatchEvent(new Event("close"));}
  }
  const ha=createHomeAssistant({token:"test",Socket});
  const stop=ha.connect({ready(){},connection(){}});
  try {
    await ha.waitForConnection();
    await assert.rejects(ha.call("history/history_during_period"),/connection closed/);
    await ha.waitForConnection();
    assert.equal(await ha.call("history/history_during_period"),"restored");
    assert.equal(sockets.length,2);
  } finally {stop();}
});
