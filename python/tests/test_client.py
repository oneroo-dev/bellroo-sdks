# SPDX-License-Identifier: MIT
import http.server
import json
import os
import sys
import threading
import time
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from bellroo import (  # noqa: E402
    AuthenticationError,
    BellrooError,
    Client,
    ForbiddenError,
    NetworkError,
    NotFoundError,
    RateLimitError,
    ValidationError,
    retry_after_seconds,
)
from bellroo._operations import OPERATION_METHODS  # noqa: E402


class FakeTransport:
    """Answers from a list, one answer for each call, and remembers what it was asked."""

    def __init__(self, answers):
        self.answers = list(answers)
        self.calls = []

    def __call__(self, method, url, headers, body, timeout):
        self.calls.append({"method": method, "url": url, "headers": headers, "body": body})
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer


def answer(body, status=200, headers=None):
    return status, headers or {}, json.dumps(body).encode("utf-8") if body is not None else b""


def make_client(answers, **extra):
    transport = FakeTransport(answers)
    waits = []
    client = Client("sra_test", "https://support.example.test/", transport=transport, sleep=waits.append, **extra)
    return client, transport, waits


class CallTest(unittest.TestCase):
    def test_sends_the_bearer_token_to_the_path_and_gives_back_the_json(self):
        client, transport, _ = make_client([answer({"data": {"id": "abc"}})])
        self.assertEqual(client.get_me(), {"data": {"id": "abc"}})
        call = transport.calls[0]
        self.assertEqual(call["url"], "https://support.example.test/v1/agent/me")
        self.assertEqual(call["headers"]["Authorization"], "Bearer sra_test")
        self.assertEqual(call["method"], "GET")

    def test_fills_the_path_encodes_the_value_and_sends_the_body_as_json(self):
        client, transport, _ = make_client([answer({"data": {}}, 201)])
        client.send_message("a b/c", {"body": "On it."})
        call = transport.calls[0]
        self.assertEqual(call["url"], "https://support.example.test/v1/agent/conversations/a%20b%2Fc/messages")
        self.assertEqual(call["method"], "POST")
        self.assertEqual(json.loads(call["body"]), {"body": "On it."})
        self.assertEqual(call["headers"]["Content-Type"], "application/json")

    def test_adds_query_parameters_and_leaves_out_the_empty_ones(self):
        client, transport, _ = make_client([answer({"data": []})])
        client.list_conversations(query={"view": "mine", "page": 2, "status": None, "flag": True})
        self.assertEqual(transport.calls[0]["url"], "https://support.example.test/v1/agent/conversations?view=mine&page=2&flag=true")

    def test_answers_an_empty_object_for_a_204(self):
        client, _, _ = make_client([(204, {}, b"")])
        self.assertEqual(client.delete_agents_by_id_sessions("x"), {})

    def test_has_one_method_for_each_operation_id_in_openapi(self):
        repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
        openapi_path = os.path.join(repo_root, "docs", "api", "openapi.json")
        with open(openapi_path, "r", encoding="utf-8") as handle:
            openapi_document = json.load(handle)
        expected_ids = []
        for path_item in openapi_document["paths"].values():
            for operation in path_item.values():
                tags = operation.get("tags", [])
                if any(tag.startswith("widget") for tag in tags):
                    continue
                expected_ids.append(operation["operationId"])
        missing = [operation_id for operation_id in expected_ids if operation_id not in OPERATION_METHODS]
        self.assertEqual(missing, [])
        client, _, _ = make_client([])
        for operation_id in expected_ids:
            method_name = OPERATION_METHODS[operation_id]
            self.assertTrue(callable(getattr(client, method_name)), method_name)


class ErrorTest(unittest.TestCase):
    def test_names_the_kind_of_failure_and_keeps_the_body(self):
        cases = [
            (401, {"message": "Unauthenticated."}, AuthenticationError),
            (403, {"message": "This action is unauthorized."}, ForbiddenError),
            (404, {"message": "Not Found"}, NotFoundError),
            (422, {"message": "Invalid", "errors": {"body": ["The body field is required."]}}, ValidationError),
        ]
        for status, body, kind in cases:
            client, _, _ = make_client([answer(body, status)])
            with self.assertRaises(kind) as caught:
                client.get_me()
            self.assertEqual(caught.exception.status, status)
            self.assertEqual(caught.exception.body, body)

    def test_a_validation_error_lists_the_field_errors(self):
        client, _, _ = make_client([answer({"message": "Invalid", "errors": {"body": ["The body field is required."]}}, 422)])
        with self.assertRaises(ValidationError) as caught:
            client.send_message("x", {"body": ""})
        self.assertEqual(caught.exception.field_errors, {"body": ["The body field is required."]})
        self.assertEqual(caught.exception.message, "Invalid")

    def test_maps_5xx_to_bellroo_error(self):
        client, _, _ = make_client([answer({"message": "Server error"}, 500)])
        with self.assertRaises(BellrooError) as caught:
            client.get_me()
        self.assertEqual(caught.exception.status, 500)
        self.assertEqual(caught.exception.body, {"message": "Server error"})

        exhausted, _, _ = make_client([answer({"message": "Bad Gateway"}, 502), answer({"message": "Bad Gateway"}, 502)], max_retries=1)
        with self.assertRaises(BellrooError) as retried_caught:
            exhausted.get_me()
        self.assertEqual(retried_caught.exception.status, 502)

    def test_a_network_failure_is_a_network_error(self):
        client, _, _ = make_client([NetworkError("down")], max_retries=0)
        with self.assertRaises(NetworkError):
            client.get_me()

    def test_urllib_transport_times_out_on_slow_local_server(self):
        class SlowHandler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                time.sleep(0.25)
                try:
                    self.send_response(200)
                    self.end_headers()
                except OSError:
                    pass

            def log_message(self, format, *args):
                pass

        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), SlowHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            port = server.server_address[1]
            client = Client("sra_test", f"http://127.0.0.1:{port}", max_retries=0, timeout_seconds=0.05)
            with self.assertRaises(NetworkError):
                client.get_me()
        finally:
            server.shutdown()
            server.server_close()


class RetryTest(unittest.TestCase):
    def test_honours_retry_after_on_a_429_for_a_get_and_then_succeeds(self):
        client, transport, waits = make_client([answer({"message": "Too many."}, 429, {"Retry-After": "3"}), answer({"data": {"ok": True}})])
        self.assertEqual(client.get_me(), {"data": {"ok": True}})
        self.assertEqual(len(transport.calls), 2)
        self.assertEqual(waits, [3.0])

    def test_backs_off_with_a_growing_wait_when_there_is_no_retry_after(self):
        client, transport, waits = make_client([answer({}, 503), answer({}, 503), answer({"data": 1})], max_retries=2)
        client.get_me()
        self.assertEqual(len(transport.calls), 3)
        self.assertTrue(0.25 <= waits[0] <= 0.5)
        self.assertTrue(0.5 <= waits[1] <= 1.0)

    def test_gives_a_rate_limit_error_with_the_wait_once_the_retries_run_out(self):
        client, transport, _ = make_client([answer({"message": "Too many."}, 429, {"Retry-After": "1"}), answer({"message": "Too many."}, 429, {"Retry-After": "7"})], max_retries=1)
        with self.assertRaises(RateLimitError) as caught:
            client.get_me()
        self.assertEqual(caught.exception.retry_after_seconds, 7.0)
        self.assertEqual(len(transport.calls), 2)

    def test_does_not_retry_a_post_unless_the_call_says_so(self):
        client, transport, _ = make_client([answer({"message": "Too many."}, 429, {"Retry-After": "1"})])
        with self.assertRaises(RateLimitError):
            client.send_message("x", {"body": "hi"})
        self.assertEqual(len(transport.calls), 1)
        again, second, _ = make_client([answer({"message": "Too many."}, 429, {"Retry-After": "1"}), answer({"data": {}}, 201)])
        again.request("POST", "/v1/agent/conversations/x/messages", body={"body": "hi", "client_message_id": "3f2504e0-4f89-41d3-9a0c-0305e82c3301"}, retry=True)
        self.assertEqual(len(second.calls), 2)

    def test_retries_a_delete_and_a_network_failure_of_a_get_and_never_a_404(self):
        client, transport, _ = make_client([answer({}, 503), (204, {}, b"")])
        client.delete_tokens_by_id("x")
        self.assertEqual(len(transport.calls), 2)
        dropped, second, _ = make_client([NetworkError("down"), answer({"data": 1})])
        dropped.get_me()
        self.assertEqual(len(second.calls), 2)
        missing, third, _ = make_client([answer({"message": "Not Found"}, 404), answer({"data": 1})])
        with self.assertRaises(NotFoundError):
            missing.get_me()
        self.assertEqual(len(third.calls), 1)

    def test_reads_retry_after_as_seconds_or_as_a_date(self):
        self.assertEqual(retry_after_seconds("5"), 5.0)
        self.assertEqual(retry_after_seconds("Wed, 21 Oct 2026 07:28:10 GMT", now=1792567680.0), 10.0)
        self.assertIsNone(retry_after_seconds("soon"))
        self.assertIsNone(retry_after_seconds(None))


class PaginateTest(unittest.TestCase):
    def test_walks_every_page_and_stops_at_the_last(self):
        meta = lambda page: {"current_page": page, "per_page": 2, "total": 3, "last_page": 2}  # noqa: E731
        client, transport, _ = make_client([answer({"data": [1, 2], "meta": meta(1)}), answer({"data": [3], "meta": meta(2)})])
        seen = list(client.paginate(lambda query: client.list_contacts(query=query), per_page=2))
        self.assertEqual(seen, [1, 2, 3])
        self.assertEqual([call["url"] for call in transport.calls], ["https://support.example.test/v1/agent/contacts?page=1&per_page=2", "https://support.example.test/v1/agent/contacts?page=2&per_page=2"])


if __name__ == "__main__":
    unittest.main()
