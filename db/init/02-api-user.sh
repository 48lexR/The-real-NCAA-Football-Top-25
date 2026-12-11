# Creates a SELECT-only user for the REST API.
# The writer (background thread) is the MARIADB_USER account, which the
# official image creates with full rights on MARIADB_DATABASE.
# Keep this file NON-executable: the image's entrypoint only *sources*
# non-executable .sh files, and only sourced files get docker_process_sql.

: "${API_DB_USER:?API_DB_USER must be set}"
: "${API_DB_PASSWORD:?API_DB_PASSWORD must be set}"

docker_process_sql --database=mysql <<-SQL
	CREATE USER IF NOT EXISTS '${API_DB_USER}'@'%' IDENTIFIED BY '${API_DB_PASSWORD}';
	GRANT SELECT ON \`${MARIADB_DATABASE}\`.* TO '${API_DB_USER}'@'%';
	FLUSH PRIVILEGES;
SQL
