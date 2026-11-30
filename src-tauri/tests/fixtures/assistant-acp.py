#!/usr/bin/python3
"""Deterministic stdio peer; never shipped as an assistant provider."""
import json
import os
import sys


def send(value):
    print(json.dumps({"jsonrpc": "2.0", **value}), flush=True)


def update(kind, text, session="fixture"):
    send({"method": "session/update", "params": {"sessionId": session, "update": {
        "sessionUpdate": kind, "content": {"type": "text", "text": text}
    }}})


pending = None
mode_switched = False
modes = {}
configs = {}
sessions = 0
scenario = ""

def config_options(session):
    model, effort = configs.get(session, ("standard", "medium"))
    efforts = ["low", "medium"] if model == "light" else ["medium", "high"]
    return [
        {"id": "model", "name": "Model", "category": "model", "type": "select", "currentValue": model,
         "options": [{"value": "standard", "name": "Standard"}, {"value": "light", "name": "Light"}]},
        {"id": "effort", "name": "Reasoning", "category": "thought_level", "type": "select", "currentValue": effort,
         "options": [{"value": value, "name": value.title()} for value in efforts]},
    ]

for line in sys.stdin:
    request = json.loads(line)
    method = request.get("method")
    request_id = request.get("id")
    if method == "initialize":
        capabilities = request["params"].get("clientCapabilities", {})
        send({"id": request_id, "result": {"protocolVersion": 1, "agentCapabilities": {}}})
    elif method == "session/new":
        sessions += 1
        session = f"fixture-{sessions}"
        send({"id": request_id, "result": {"sessionId": session, "configOptions": config_options(session), "modes": {
            "currentModeId": "read-only", "availableModes": [
                {"id": "read-only", "name": "Read only"},
                {"id": "write", "name": "Write", "description": "Edit files"}]
        }}})
    elif method == "session/set_mode":
        assert request["params"]["modeId"] in ("read-only", "write")
        mode_switched = True
        modes[request["params"]["sessionId"]] = request["params"]["modeId"]
        send({"id": request_id, "result": {}})
    elif method == "session/set_config_option":
        session = request["params"]["sessionId"]
        key, value = request["params"]["configId"], request["params"]["value"]
        model, effort = configs.get(session, ("standard", "medium"))
        if key == "model" and value in ("standard", "light"):
            model, effort = value, "medium"
        elif key == "effort" and value in (["low", "medium"] if model == "light" else ["medium", "high"]):
            effort = value
        else:
            send({"id": request_id, "error": {"code": -32602, "message": "Invalid option"}})
            continue
        configs[session] = (model, effort)
        send({"id": request_id, "result": {"configOptions": config_options(session)}})
    elif method == "session/prompt":
        pending = request_id
        scenario = request["params"]["prompt"][0]["text"]
        session = request["params"]["sessionId"]
        if scenario.startswith("config:"):
            update("agent_message_chunk", ":".join(configs.get(session, ("standard", "medium"))), session)
            send({"id": pending, "result": {"stopReason": "end_turn"}})
            continue
        if scenario.startswith("mode:"):
            update("agent_message_chunk", "mode:" + modes.get(session, "read-only"), session)
            send({"id": pending, "result": {"stopReason": "end_turn"}})
            continue
        if scenario.startswith("cwd:"):
            # Where the agent was started, so tests can check it works in the notes folder.
            update("agent_message_chunk", os.getcwd(), session)
            send({"id": pending, "result": {"stopReason": "end_turn"}})
            continue
        if scenario.startswith("fs:"):
            # Read a note through Glade, write a new one from it, then try a path outside the folder.
            asking = session
            if not capabilities.get("fs", {}).get("readTextFile"):
                update("agent_message_chunk", "no fs", session)
                send({"id": pending, "result": {"stopReason": "end_turn"}})
                continue
            send({"id": "read", "method": "fs/read_text_file", "params": {"sessionId": session, "path": os.path.join(os.getcwd(), "plan.md")}})
            continue
        if scenario.startswith("ask:"):
            # Ask before a tool runs, then say what the user chose.
            asking = session
            send({"id": "ask", "method": "session/request_permission", "params": {
                "sessionId": session, "toolCall": {"toolCallId": "rm", "title": "Delete old.md", "kind": "delete",
                    "rawInput": {"command": "rm old.md"}, "locations": [{"path": "old.md"}]},
                "options": [{"optionId": "yes", "name": "Allow", "kind": "allow_once"}, {"optionId": "no", "name": "Reject", "kind": "reject_once"}]
            }})
            continue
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
    elif request_id == "read":
        read = request["result"]["content"]
        send({"id": "write", "method": "fs/write_text_file", "params": {"sessionId": asking, "path": os.path.join(os.getcwd(), "new", "copy.md"), "content": read}})
    elif request_id == "write":
        send({"id": "outside", "method": "fs/write_text_file", "params": {"sessionId": asking, "path": os.path.join(os.path.dirname(os.getcwd()), "escape.md"), "content": "x"}})
    elif request_id == "outside":
        update("agent_message_chunk", "outside:" + ("refused" if "error" in request else "written"), asking)
        send({"id": pending, "result": {"stopReason": "end_turn"}})
    elif request_id == "ask":
        outcome = request["result"]["outcome"]
        update("agent_message_chunk", "chose:" + outcome.get("optionId", outcome["outcome"]), asking)
        send({"id": pending, "result": {"stopReason": "end_turn"}})
    elif request_id == "permission":
        assert request["result"]["outcome"]["outcome"] == "cancelled"
        update("agent_message_chunk", "from ACP", session)
        send({"id": pending, "result": {"stopReason": "max_tokens" if scenario == "incomplete" else "end_turn"}})
    elif method == "session/cancel":
        send({"id": pending, "result": {"stopReason": "cancelled"}})
