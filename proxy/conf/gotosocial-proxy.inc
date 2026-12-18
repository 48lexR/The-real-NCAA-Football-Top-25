# Forwarding to GoToSocial, shared by every location in gotosocial.inc.
set $gts_upstream http://gotosocial:8080;
proxy_pass $gts_upstream;     # no URI part: the request path is passed through
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
client_max_body_size 8m;      # incoming federated activities
