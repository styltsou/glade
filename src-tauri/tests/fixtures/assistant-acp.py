#!/usr/bin/python3
"""Deterministic stdio peer; never shipped as an assistant provider."""
import json
import sys


def send(value):
    print(json.dumps({"jsonrpc": "2.0", **value}), flush=True)


def update(kind, text, session="fixture"):
    send({"method": "session/update", "params": {"sessionId": session, "update": {
        "sessionUpdate": kind, "content": {"type": "text", "text": text}
    }}})


pending = None
mode_switched = False
sessions = 0
scenario = ""
for line in sys.stdin:
    request = json.loads(line)
    method = request.get("method")
    request_id = request.get("id")
    if method == "initialize":
        assert not request["params"].get("clientCapabilities", {}).get("fs", {}).get("writeTextFile")
        send({"id": request_id, "result": {"protocolVersion": 1, "agentCapabilities": {}}})
    elif method == "session/new":
        sessions += 1
        send({"id": request_id, "result": {"sessionId": f"fixture-{sessions}", "modes": {
            "currentModeId": "read-only", "availableModes": [{"id": "read-only", "name": "Read only"}]
        }}})
    elif method == "session/set_mode":
        assert request["params"]["modeId"] == "read-only"
        mode_switched = True
        send({"id": request_id, "result": {}})
    elif method == "session/prompt":
        pending = request_id
        scenario = request["params"]["prompt"][0]["text"]
        session = request["params"]["sessionId"]
        if scenario.startswith("echo:"):
            # A warm agent: answers in the session it was asked in.
            update("agent_message_chunk", f"{session}:{scenario}", session)
            send({"id": pending, "result": {"stopReason": "end_turn"}})
            continue
        assert scenario != "no-modes" or not mode_switched
        update("agent_thought_chunk", "private reasoning", session)
        update("future_optional_update", "ignore this", session)
        update("agent_message_chunk", "wrong conversation", "another-session")
        if scenario == "auth-error":
            send({"id": pending, "error": {"code": -32000, "message": "Authentication required"}})
        elif scenario == "oversized":
            sys.stdout.write("x" * (2 * 1024 * 1024 + 1) + "\n")
            sys.stdout.flush()
        elif scenario == "cancel":
            update("agent_message_chunk", "Partial draft", session)
        else:
            update("agent_message_chunk", "Hello ", session)
            send({"id": "permission", "method": "session/request_permission", "params": {
                "sessionId": session, "toolCall": {"toolCallId": "edit", "title": "Write a note", "kind": "edit"},
                "options": [{"optionId": "allow", "name": "Allow once", "kind": "allow_once"}, {"optionId": "deny", "name": "Reject once", "kind": "reject_once"}]
            }})
    elif request_id == "permission":
        assert request["result"]["outcome"]["outcome"] == "cancelled"
        update("agent_message_chunk", "from ACP", session)
        send({"id": pending, "result": {"stopReason": "max_tokens" if scenario == "incomplete" else "end_turn"}})
    elif method == "session/cancel":
        send({"id": pending, "result": {"stopReason": "cancelled"}})
