<?php

declare(strict_types=1);

namespace BanglaXpress\Pay;

use RuntimeException;

class ApiException extends RuntimeException
{
    private int $httpStatus;
    private string $errorCode;
    private ?string $correlationId;
    private array $rawBody;

    public function __construct(
        string $message,
        int $httpStatus = 0,
        string $errorCode = 'api_error',
        ?string $correlationId = null,
        array $rawBody = [],
        ?\Throwable $previous = null
    ) {
        parent::__construct($message, $httpStatus, $previous);
        $this->httpStatus = $httpStatus;
        $this->errorCode = $errorCode;
        $this->correlationId = $correlationId;
        $this->rawBody = $rawBody;
    }

    public function getHttpStatus(): int
    {
        return $this->httpStatus;
    }

    public function getErrorCode(): string
    {
        return $this->errorCode;
    }

    public function getCorrelationId(): ?string
    {
        return $this->correlationId;
    }

    public function getRawBody(): array
    {
        return $this->rawBody;
    }
}
